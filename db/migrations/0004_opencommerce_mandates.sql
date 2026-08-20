CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_sessions_exact_quote_contract_unique
  ON opencommerce_sessions (merchant_id, session_id, quote_id, contract_id, contract_version, contract_hash);

CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_quotes_exact_price_unique
  ON opencommerce_quotes (
    merchant_id,
    quote_id,
    contract_id,
    contract_version,
    contract_hash,
    currency,
    total_amount_minor
  );

CREATE TABLE IF NOT EXISTS opencommerce_mandates (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  mandate_id text NOT NULL CHECK (length(mandate_id) BETWEEN 1 AND 256),
  session_id text NOT NULL,
  quote_id text NOT NULL,
  contract_id text NOT NULL,
  contract_version integer NOT NULL CHECK (contract_version > 0),
  contract_hash text NOT NULL CHECK (contract_hash ~ '^sha256:[0-9a-f]{64}$'),
  currency text NOT NULL CHECK (length(currency) = 3),
  total_amount_minor bigint NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  body_digest text NOT NULL CHECK (body_digest ~ '^sha256:[0-9a-f]{64}$'),
  merchant_authorization text NOT NULL CHECK (length(merchant_authorization) > 0),
  status text NOT NULL CHECK (status IN ('active', 'consumed', 'expired', 'revoked')),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  consumed_at timestamptz,
  expired_at timestamptz,
  revoked_at timestamptz,
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, mandate_id),
  FOREIGN KEY (merchant_id, session_id, quote_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_sessions (
      merchant_id,
      session_id,
      quote_id,
      contract_id,
      contract_version,
      contract_hash
    ),
  FOREIGN KEY (merchant_id, quote_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_quotes (merchant_id, quote_id, contract_id, contract_version, contract_hash),
  FOREIGN KEY (merchant_id, quote_id, contract_id, contract_version, contract_hash, currency, total_amount_minor)
    REFERENCES opencommerce_quotes (
      merchant_id,
      quote_id,
      contract_id,
      contract_version,
      contract_hash,
      currency,
      total_amount_minor
    ),
  FOREIGN KEY (merchant_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_contracts (merchant_id, contract_id, version, contract_hash),
  CHECK (expires_at > issued_at),
  CHECK (created_at = issued_at),
  CHECK (updated_at >= created_at),
  CHECK ((status = 'active' AND consumed_at IS NULL AND expired_at IS NULL AND revoked_at IS NULL)
    OR (status = 'consumed' AND consumed_at IS NOT NULL AND expired_at IS NULL AND revoked_at IS NULL AND updated_at = consumed_at)
    OR (status = 'expired' AND expired_at IS NOT NULL AND consumed_at IS NULL AND revoked_at IS NULL AND updated_at = expired_at)
    OR (status = 'revoked' AND revoked_at IS NOT NULL AND consumed_at IS NULL AND expired_at IS NULL AND updated_at = revoked_at)),
  CHECK (
    body ? 'mandate_id'
    AND body ? 'session_id'
    AND body ? 'merchant_id'
    AND body ? 'contract_id'
    AND body ? 'contract_version'
    AND body ? 'contract_hash'
    AND body ? 'quote_id'
    AND body ? 'total'
    AND body ? 'issued_at'
    AND body ? 'expires_at'
    AND jsonb_typeof(body->'total') = 'object'
    AND (body->'total') ? 'currency'
    AND (body->'total') ? 'amount_minor'
    AND body->>'mandate_id' = mandate_id
    AND body->>'session_id' = session_id
    AND body->>'merchant_id' = merchant_id
    AND body->>'contract_id' = contract_id
    AND ((body->>'contract_version')::integer) = contract_version
    AND body->>'contract_hash' = contract_hash
    AND body->>'quote_id' = quote_id
    AND body->'total'->>'currency' = currency
    AND ((body->'total'->>'amount_minor')::bigint) = total_amount_minor
    AND ((body->>'issued_at')::timestamptz) = issued_at
    AND ((body->>'expires_at')::timestamptz) = expires_at
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_mandates_one_active_session
  ON opencommerce_mandates (merchant_id, session_id)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_mandates_one_active_quote
  ON opencommerce_mandates (merchant_id, quote_id)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_mandates_event_correlation_unique
  ON opencommerce_mandates (merchant_id, mandate_id, session_id, quote_id);
CREATE INDEX IF NOT EXISTS opencommerce_mandates_expiry
  ON opencommerce_mandates (merchant_id, status, expires_at);

CREATE OR REPLACE FUNCTION opencommerce_guard_mandate_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.mandate_id IS DISTINCT FROM OLD.mandate_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.contract_version IS DISTINCT FROM OLD.contract_version
     OR NEW.contract_hash IS DISTINCT FROM OLD.contract_hash
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.total_amount_minor IS DISTINCT FROM OLD.total_amount_minor
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.body_digest IS DISTINCT FROM OLD.body_digest
     OR NEW.merchant_authorization IS DISTINCT FROM OLD.merchant_authorization
     OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.stored_at IS DISTINCT FROM OLD.stored_at THEN
    RAISE EXCEPTION 'OpenCommerce Mandate identity, body, signature, and bindings are immutable';
  END IF;

  IF OLD.status <> 'active' OR NEW.status NOT IN ('consumed', 'expired', 'revoked') THEN
    RAISE EXCEPTION 'Invalid OpenCommerce Mandate lifecycle transition: % -> %', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_mandates_guard_update ON opencommerce_mandates;
CREATE TRIGGER opencommerce_mandates_guard_update
BEFORE UPDATE ON opencommerce_mandates
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_mandate_update();

ALTER TABLE opencommerce_events
  ADD COLUMN IF NOT EXISTS mandate_id text;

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
    'quote_rejected',
    'mandate_issued',
    'mandate_consumed',
    'mandate_expired',
    'mandate_revoked'
  ));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'opencommerce_events_mandate_lifecycle_correlation_check'
  ) THEN
    ALTER TABLE opencommerce_events
      ADD CONSTRAINT opencommerce_events_mandate_lifecycle_correlation_check
      CHECK (
        (type NOT IN ('mandate_issued', 'mandate_consumed', 'mandate_expired', 'mandate_revoked') AND mandate_id IS NULL)
        OR
        (type IN ('mandate_issued', 'mandate_consumed', 'mandate_expired', 'mandate_revoked')
          AND mandate_id IS NOT NULL
          AND session_id IS NOT NULL
          AND quote_id IS NOT NULL)
      );
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'opencommerce_events_mandate_fkey'
  ) THEN
    ALTER TABLE opencommerce_events
      ADD CONSTRAINT opencommerce_events_mandate_fkey
      FOREIGN KEY (merchant_id, mandate_id)
      REFERENCES opencommerce_mandates (merchant_id, mandate_id);
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'opencommerce_events_mandate_correlation_fkey'
  ) THEN
    ALTER TABLE opencommerce_events
      ADD CONSTRAINT opencommerce_events_mandate_correlation_fkey
      FOREIGN KEY (merchant_id, mandate_id, session_id, quote_id)
      REFERENCES opencommerce_mandates (merchant_id, mandate_id, session_id, quote_id);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS opencommerce_events_mandate_timeline
  ON opencommerce_events (merchant_id, mandate_id, event_sequence)
  WHERE mandate_id IS NOT NULL;
