CREATE TABLE IF NOT EXISTS opencommerce_executions (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  execution_attempt_id text NOT NULL CHECK (length(execution_attempt_id) BETWEEN 1 AND 256),
  session_id text NOT NULL,
  quote_id text NOT NULL,
  mandate_id text NOT NULL,
  contract_id text NOT NULL,
  contract_version integer NOT NULL CHECK (contract_version > 0),
  contract_hash text NOT NULL CHECK (contract_hash ~ '^sha256:[0-9a-f]{64}$'),
  adapter_id text NOT NULL CHECK (length(adapter_id) BETWEEN 1 AND 64),
  currency text NOT NULL CHECK (length(currency) = 3),
  total_amount_minor bigint NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'succeeded', 'failed', 'in_doubt')),
  provider_reference text,
  failure_code text,
  failure_reason text,
  reconcile_count integer NOT NULL DEFAULT 0 CHECK (reconcile_count >= 0),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  succeeded_at timestamptz,
  failed_at timestamptz,
  in_doubt_at timestamptz,
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, execution_attempt_id),
  -- Exact correlation to one Mandate, which itself is exact-bound to its
  -- Session, Quote and Contract by migration 0004.
  FOREIGN KEY (merchant_id, mandate_id, session_id, quote_id)
    REFERENCES opencommerce_mandates (merchant_id, mandate_id, session_id, quote_id),
  FOREIGN KEY (merchant_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_contracts (merchant_id, contract_id, version, contract_hash),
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
  CHECK (updated_at >= created_at),
  CHECK (succeeded_at IS NULL OR succeeded_at >= created_at),
  CHECK (failed_at IS NULL OR failed_at >= created_at),
  CHECK (in_doubt_at IS NULL OR in_doubt_at >= created_at),
  CHECK (NOT (succeeded_at IS NOT NULL AND failed_at IS NOT NULL)),
  -- Per-state shape. Ambiguity detail is required for in_doubt so an unknown
  -- outcome can never masquerade as a clean failure.
  CHECK (
    (state = 'pending'
      AND provider_reference IS NULL AND failure_code IS NULL AND failure_reason IS NULL
      AND succeeded_at IS NULL AND failed_at IS NULL AND in_doubt_at IS NULL
      AND reconcile_count = 0)
    OR (state = 'succeeded'
      AND provider_reference IS NOT NULL AND failure_code IS NULL AND failure_reason IS NULL
      AND succeeded_at IS NOT NULL AND failed_at IS NULL AND updated_at = succeeded_at)
    OR (state = 'failed'
      AND provider_reference IS NULL AND failure_code IS NOT NULL AND failure_reason IS NOT NULL
      AND failed_at IS NOT NULL AND succeeded_at IS NULL AND updated_at = failed_at)
    OR (state = 'in_doubt'
      AND provider_reference IS NULL AND failure_code IS NOT NULL AND failure_reason IS NOT NULL
      AND in_doubt_at IS NOT NULL AND succeeded_at IS NULL AND failed_at IS NULL
      AND updated_at >= in_doubt_at)
  ),
  CHECK (
    document ? 'execution_attempt_id'
    AND document ? 'merchant_id'
    AND document ? 'session_id'
    AND document ? 'quote_id'
    AND document ? 'mandate_id'
    AND document ? 'contract_id'
    AND document ? 'contract_version'
    AND document ? 'contract_hash'
    AND document ? 'adapter_id'
    AND document ? 'total'
    AND document ? 'state'
    AND document ? 'reconcile_count'
    AND jsonb_typeof(document->'total') = 'object'
    AND (document->'total') ? 'currency'
    AND (document->'total') ? 'amount_minor'
    AND document->>'execution_attempt_id' = execution_attempt_id
    AND document->>'merchant_id' = merchant_id
    AND document->>'session_id' = session_id
    AND document->>'quote_id' = quote_id
    AND document->>'mandate_id' = mandate_id
    AND document->>'contract_id' = contract_id
    AND ((document->>'contract_version')::integer) = contract_version
    AND document->>'contract_hash' = contract_hash
    AND document->>'adapter_id' = adapter_id
    AND document->'total'->>'currency' = currency
    AND ((document->'total'->>'amount_minor')::bigint) = total_amount_minor
    AND document->>'state' = state
    AND ((document->>'reconcile_count')::integer) = reconcile_count
    AND ((document->>'created_at')::timestamptz) = created_at
    AND ((document->>'updated_at')::timestamptz) = updated_at
  )
);

-- The double-execution guard: at most one open attempt per Mandate. An in_doubt
-- attempt keeps holding the Mandate until reconciliation resolves it.
CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_executions_one_open_per_mandate
  ON opencommerce_executions (merchant_id, mandate_id)
  WHERE state IN ('pending', 'in_doubt');

CREATE INDEX IF NOT EXISTS opencommerce_executions_session
  ON opencommerce_executions (merchant_id, session_id, created_at);

CREATE INDEX IF NOT EXISTS opencommerce_executions_open
  ON opencommerce_executions (merchant_id, state, updated_at)
  WHERE state IN ('pending', 'in_doubt');

CREATE OR REPLACE FUNCTION opencommerce_guard_execution_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.execution_attempt_id IS DISTINCT FROM OLD.execution_attempt_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
     OR NEW.mandate_id IS DISTINCT FROM OLD.mandate_id
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.contract_version IS DISTINCT FROM OLD.contract_version
     OR NEW.contract_hash IS DISTINCT FROM OLD.contract_hash
     OR NEW.adapter_id IS DISTINCT FROM OLD.adapter_id
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.total_amount_minor IS DISTINCT FROM OLD.total_amount_minor
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.stored_at IS DISTINCT FROM OLD.stored_at THEN
    RAISE EXCEPTION 'OpenCommerce execution identity and bindings are immutable';
  END IF;

  IF OLD.state NOT IN ('pending', 'in_doubt')
     OR NEW.state NOT IN ('succeeded', 'failed', 'in_doubt') THEN
    RAISE EXCEPTION 'Invalid OpenCommerce execution transition: % -> %', OLD.state, NEW.state;
  END IF;

  -- Only reconciliation acts on an in_doubt attempt; dispatch runs once.
  IF OLD.state = 'pending' AND NEW.reconcile_count <> OLD.reconcile_count THEN
    RAISE EXCEPTION 'OpenCommerce execution reconcile_count may only advance from in_doubt';
  END IF;
  IF OLD.state = 'in_doubt' AND NEW.reconcile_count <> OLD.reconcile_count + 1 THEN
    RAISE EXCEPTION 'OpenCommerce execution reconciliation must advance reconcile_count by one';
  END IF;

  -- The moment an attempt first became ambiguous is itself evidence.
  IF OLD.in_doubt_at IS NOT NULL AND NEW.in_doubt_at IS DISTINCT FROM OLD.in_doubt_at THEN
    RAISE EXCEPTION 'OpenCommerce execution in_doubt_at is immutable once set';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_executions_guard_update ON opencommerce_executions;
CREATE TRIGGER opencommerce_executions_guard_update
BEFORE UPDATE ON opencommerce_executions
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_execution_update();

-- Execution lifecycle events are Mandate-correlated, exactly like the Sprint 2
-- mandate lifecycle events.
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
    'mandate_revoked',
    'execution_requested',
    'execution_succeeded',
    'execution_failed',
    'execution_in_doubt',
    'execution_recovered'
  ));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'opencommerce_events_mandate_lifecycle_correlation_check'
      AND conrelid = 'opencommerce_events'::regclass
  ) THEN
    ALTER TABLE opencommerce_events
      DROP CONSTRAINT opencommerce_events_mandate_lifecycle_correlation_check;
  END IF;
END;
$$;

ALTER TABLE opencommerce_events
  ADD CONSTRAINT opencommerce_events_mandate_lifecycle_correlation_check
  CHECK (
    (type NOT IN (
      'mandate_issued', 'mandate_consumed', 'mandate_expired', 'mandate_revoked',
      'execution_requested', 'execution_succeeded', 'execution_failed',
      'execution_in_doubt', 'execution_recovered'
    ) AND mandate_id IS NULL)
    OR
    (type IN (
      'mandate_issued', 'mandate_consumed', 'mandate_expired', 'mandate_revoked',
      'execution_requested', 'execution_succeeded', 'execution_failed',
      'execution_in_doubt', 'execution_recovered'
    )
      AND mandate_id IS NOT NULL
      AND session_id IS NOT NULL
      AND quote_id IS NOT NULL)
  );
