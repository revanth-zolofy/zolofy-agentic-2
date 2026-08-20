-- Buyer authorization grants on Commerce Sessions.
--
-- Additive only: every column is nullable, no existing row is rewritten, and
-- no existing constraint is narrowed. Sessions created before this migration
-- simply carry no grant and can never be buyer-authorized, which is the
-- correct outcome rather than a backfill.
--
-- Only the SHA-256 digest of a grant is ever stored. The secret itself exists
-- in the mint response and nowhere else. Redemption clears the digest in the
-- same transaction that records the acceptance, which is what makes a grant
-- single-use.

ALTER TABLE opencommerce_sessions
  ADD COLUMN IF NOT EXISTS authorization_grant_digest text,
  ADD COLUMN IF NOT EXISTS authorization_grant_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS authorization_quote_id text,
  ADD COLUMN IF NOT EXISTS authorized_at timestamptz,
  ADD COLUMN IF NOT EXISTS authorized_mandate_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_sessions_authorization_digest_format_check'
      AND conrelid = 'opencommerce_sessions'::regclass
  ) THEN
    ALTER TABLE opencommerce_sessions
      ADD CONSTRAINT opencommerce_sessions_authorization_digest_format_check
      CHECK (authorization_grant_digest IS NULL
             OR authorization_grant_digest ~ '^sha256:[0-9a-f]{64}$');
  END IF;
END;
$$;

-- An armed grant is always complete: digest, expiry, and the exact Quote it
-- authorizes travel together or not at all.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_sessions_authorization_armed_check'
      AND conrelid = 'opencommerce_sessions'::regclass
  ) THEN
    ALTER TABLE opencommerce_sessions
      ADD CONSTRAINT opencommerce_sessions_authorization_armed_check
      CHECK (authorization_grant_digest IS NULL
             OR (authorization_grant_expires_at IS NOT NULL
                 AND authorization_quote_id IS NOT NULL));
  END IF;
END;
$$;

-- A grant may only ever authorize the Quote the Session actually resolved to.
-- This is the database-level half of the exact-Quote binding; the application
-- additionally requires the caller to name the Quote explicitly.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_sessions_authorization_quote_binding_check'
      AND conrelid = 'opencommerce_sessions'::regclass
  ) THEN
    ALTER TABLE opencommerce_sessions
      ADD CONSTRAINT opencommerce_sessions_authorization_quote_binding_check
      CHECK (authorization_quote_id IS NULL
             OR authorization_quote_id IS NOT DISTINCT FROM quote_id);
  END IF;
END;
$$;

-- Redemption is terminal: an authorized Session holds no live digest, and it
-- names the Mandate that authorization produced.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_sessions_authorization_consumed_check'
      AND conrelid = 'opencommerce_sessions'::regclass
  ) THEN
    ALTER TABLE opencommerce_sessions
      ADD CONSTRAINT opencommerce_sessions_authorization_consumed_check
      CHECK (authorized_at IS NULL
             OR (authorization_grant_digest IS NULL
                 AND authorized_mandate_id IS NOT NULL
                 AND authorization_quote_id IS NOT NULL));
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_sessions_authorized_mandate_check'
      AND conrelid = 'opencommerce_sessions'::regclass
  ) THEN
    ALTER TABLE opencommerce_sessions
      ADD CONSTRAINT opencommerce_sessions_authorized_mandate_check
      CHECK (authorized_mandate_id IS NULL OR authorized_at IS NOT NULL);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS opencommerce_sessions_armed_authorization
  ON opencommerce_sessions (merchant_id, authorization_grant_expires_at)
  WHERE authorization_grant_digest IS NOT NULL;

-- The Sprint 1 guard from migration 0003 permits an UPDATE only as part of the
-- resolving -> open/needs_input/unresolvable transition, which would reject
-- arming or spending a grant on an already-open Session.
--
-- This replacement widens it by exactly one case: an update that leaves both
-- `state` and `quote_id` untouched is an authorization-only write and is
-- allowed through. Every identity and snapshot immutability rule, and every
-- state-transition rule, is preserved verbatim. The authorization columns
-- themselves are policed by opencommerce_guard_session_authorization below,
-- and document/column agreement is still enforced by the table CHECKs.
CREATE OR REPLACE FUNCTION opencommerce_guard_session_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.contract_version IS DISTINCT FROM OLD.contract_version
     OR NEW.contract_hash IS DISTINCT FROM OLD.contract_hash
     OR NEW.intent_snapshot IS DISTINCT FROM OLD.intent_snapshot
     OR NEW.input_snapshot IS DISTINCT FROM OLD.input_snapshot
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.stored_at IS DISTINCT FROM OLD.stored_at
     OR (NEW.document - 'state' - 'quote_id' - 'updated_at') IS DISTINCT FROM (OLD.document - 'state' - 'quote_id' - 'updated_at') THEN
    RAISE EXCEPTION 'OpenCommerce Session authority and snapshots are immutable';
  END IF;

  IF NEW.state IS NOT DISTINCT FROM OLD.state
     AND NEW.quote_id IS NOT DISTINCT FROM OLD.quote_id THEN
    RETURN NEW;
  END IF;

  IF NOT (OLD.state = 'resolving' AND NEW.state IN ('open', 'needs_input', 'unresolvable')) THEN
    RAISE EXCEPTION 'Invalid OpenCommerce Session transition: % -> %', OLD.state, NEW.state;
  END IF;

  IF NEW.state = 'open' AND NEW.quote_id IS NULL THEN
    RAISE EXCEPTION 'OpenCommerce open Session requires a Quote';
  END IF;
  IF NEW.state IN ('needs_input', 'unresolvable') AND NEW.quote_id IS NOT NULL THEN
    RAISE EXCEPTION 'OpenCommerce unresolved Session cannot link a Quote';
  END IF;

  RETURN NEW;
END;
$$;

-- Authorization state is append-once. A spent grant can never be re-armed, and
-- neither the Quote binding nor the redemption record can be rewritten, so a
-- second authorization cannot be manufactured by UPDATE.
--
-- This is a separate trigger from opencommerce_guard_session_update so the
-- state-machine rules and the authorization rules stay independently
-- readable. Both fire BEFORE UPDATE, in name order.
CREATE OR REPLACE FUNCTION opencommerce_guard_session_authorization()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.authorization_grant_digest IS NULL
     AND NEW.authorization_grant_digest IS NOT NULL
     AND OLD.authorized_at IS NOT NULL THEN
    RAISE EXCEPTION 'OpenCommerce Session authorization grant cannot be re-armed after redemption';
  END IF;

  IF OLD.authorization_quote_id IS NOT NULL
     AND NEW.authorization_quote_id IS DISTINCT FROM OLD.authorization_quote_id THEN
    RAISE EXCEPTION 'OpenCommerce Session authorization Quote binding is immutable';
  END IF;

  IF OLD.authorized_at IS NOT NULL
     AND (NEW.authorized_at IS DISTINCT FROM OLD.authorized_at
          OR NEW.authorized_mandate_id IS DISTINCT FROM OLD.authorized_mandate_id) THEN
    RAISE EXCEPTION 'OpenCommerce Session authorization record is immutable';
  END IF;

  IF OLD.authorization_grant_expires_at IS NOT NULL
     AND NEW.authorization_grant_expires_at IS DISTINCT FROM OLD.authorization_grant_expires_at THEN
    RAISE EXCEPTION 'OpenCommerce Session authorization grant expiry is immutable';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_sessions_guard_authorization ON opencommerce_sessions;
CREATE TRIGGER opencommerce_sessions_guard_authorization
BEFORE UPDATE ON opencommerce_sessions
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_session_authorization();

-- Widen the Event type domain for the buyer's acceptance fact. Same additive
-- drop/re-add of the named CHECK that migrations 0004 and 0005 already use.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_events_type_check'
      AND conrelid = 'opencommerce_events'::regclass
  ) THEN
    ALTER TABLE opencommerce_events DROP CONSTRAINT opencommerce_events_type_check;
  END IF;
END;
$$;

ALTER TABLE opencommerce_events
  ADD CONSTRAINT opencommerce_events_type_check CHECK (type IN (
    'intent_received',
    'inputs_updated',
    'resolution_started',
    'resolution_failed',
    'quote_created',
    'merchant_review_requested',
    'quote_edited',
    'quote_approved',
    'quote_accepted',
    'quote_rejected',
    'mandate_issued',
    'mandate_consumed',
    'mandate_expired',
    'mandate_revoked',
    'execution_requested',
    'execution_succeeded',
    'execution_failed',
    'execution_in_doubt',
    'execution_recovered'
  ));
