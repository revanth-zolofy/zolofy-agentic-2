CREATE TABLE IF NOT EXISTS opencommerce_merchants (
  merchant_id text PRIMARY KEY CHECK (length(merchant_id) BETWEEN 1 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS opencommerce_contracts (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  contract_id text NOT NULL CHECK (length(contract_id) BETWEEN 1 AND 256),
  version integer NOT NULL CHECK (version > 0),
  schema_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  contract_hash text NOT NULL CHECK (contract_hash ~ '^sha256:[0-9a-f]{64}$'),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  created_at timestamptz NOT NULL,
  updated_at timestamptz,
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, contract_id, version),
  UNIQUE (merchant_id, contract_id, version, contract_hash),
  CHECK (document->>'merchant_id' = merchant_id),
  CHECK (document->>'contract_id' = contract_id),
  CHECK ((document->>'version')::integer = version),
  CHECK (document->>'schema_version' = schema_version),
  CHECK (document->>'status' = status),
  CHECK (document->>'contract_hash' = contract_hash)
);

CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_contracts_one_published
  ON opencommerce_contracts (merchant_id)
  WHERE status = 'published';
CREATE INDEX IF NOT EXISTS opencommerce_contracts_latest
  ON opencommerce_contracts (merchant_id, contract_id, version DESC);
CREATE INDEX IF NOT EXISTS opencommerce_contracts_status
  ON opencommerce_contracts (merchant_id, status, version DESC);

CREATE TABLE IF NOT EXISTS opencommerce_quotes (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  quote_id text NOT NULL CHECK (length(quote_id) BETWEEN 1 AND 256),
  contract_id text NOT NULL,
  contract_version integer NOT NULL CHECK (contract_version > 0),
  contract_hash text NOT NULL CHECK (contract_hash ~ '^sha256:[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('draft', 'needs_merchant_review', 'issued', 'accepted', 'rejected')),
  currency text NOT NULL CHECK (length(currency) = 3),
  total_amount_minor bigint NOT NULL,
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, quote_id),
  FOREIGN KEY (merchant_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_contracts (merchant_id, contract_id, version, contract_hash),
  CHECK (document->>'merchant_id' = merchant_id),
  CHECK (document->>'quote_id' = quote_id),
  CHECK (document->>'contract_id' = contract_id),
  CHECK ((document->>'contract_version')::integer = contract_version),
  CHECK (document->>'contract_hash' = contract_hash),
  CHECK (document->>'status' = status),
  CHECK (document->>'currency' = currency),
  CHECK (((document->'total'->>'amount_minor')::bigint) = total_amount_minor),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS opencommerce_quotes_status
  ON opencommerce_quotes (merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS opencommerce_quotes_contract
  ON opencommerce_quotes (merchant_id, contract_id, contract_version);
CREATE INDEX IF NOT EXISTS opencommerce_quotes_hash
  ON opencommerce_quotes (merchant_id, contract_hash);
CREATE INDEX IF NOT EXISTS opencommerce_quotes_expiry
  ON opencommerce_quotes (merchant_id, expires_at);

CREATE TABLE IF NOT EXISTS opencommerce_events (
  event_sequence bigint GENERATED ALWAYS AS IDENTITY,
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  event_id text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 512),
  quote_id text,
  type text NOT NULL CHECK (type IN (
    'intent_received',
    'inputs_updated',
    'resolution_started',
    'resolution_failed',
    'quote_created',
    'merchant_review_requested',
    'quote_edited',
    'quote_approved',
    'quote_rejected'
  )),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  occurred_at timestamptz NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 512),
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, event_id),
  UNIQUE (merchant_id, idempotency_key),
  FOREIGN KEY (merchant_id, quote_id)
    REFERENCES opencommerce_quotes (merchant_id, quote_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_events_sequence
  ON opencommerce_events (event_sequence);
CREATE INDEX IF NOT EXISTS opencommerce_events_merchant_timeline
  ON opencommerce_events (merchant_id, event_sequence);
CREATE INDEX IF NOT EXISTS opencommerce_events_quote_timeline
  ON opencommerce_events (merchant_id, quote_id, event_sequence)
  WHERE quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS opencommerce_events_analysis
  ON opencommerce_events (merchant_id, type, occurred_at DESC);

CREATE OR REPLACE FUNCTION opencommerce_guard_contract_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
     OR NEW.contract_hash IS DISTINCT FROM OLD.contract_hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
     OR NEW.stored_at IS DISTINCT FROM OLD.stored_at
     OR (NEW.document - 'status') IS DISTINCT FROM (OLD.document - 'status') THEN
    RAISE EXCEPTION 'OpenCommerce Contract commercial content is immutable per version';
  END IF;

  IF NOT (
    (OLD.status = 'draft' AND NEW.status = 'published') OR
    (OLD.status = 'published' AND NEW.status = 'archived')
  ) THEN
    RAISE EXCEPTION 'Invalid OpenCommerce Contract lifecycle transition: % -> %', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_contracts_guard_update ON opencommerce_contracts;
CREATE TRIGGER opencommerce_contracts_guard_update
BEFORE UPDATE ON opencommerce_contracts
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_contract_update();

CREATE OR REPLACE FUNCTION opencommerce_guard_quote_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  content_changed boolean;
BEGIN
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.contract_version IS DISTINCT FROM OLD.contract_version
     OR NEW.contract_hash IS DISTINCT FROM OLD.contract_hash
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.stored_at IS DISTINCT FROM OLD.stored_at THEN
    RAISE EXCEPTION 'OpenCommerce Quote identity and contract binding are immutable';
  END IF;

  content_changed := (NEW.document - 'status') IS DISTINCT FROM (OLD.document - 'status');

  IF OLD.status IN ('accepted', 'rejected') THEN
    RAISE EXCEPTION 'OpenCommerce Quote is terminal in status %', OLD.status;
  END IF;

  IF OLD.status = 'issued' THEN
    IF NEW.status NOT IN ('accepted', 'rejected') OR content_changed
       OR NEW.total_amount_minor IS DISTINCT FROM OLD.total_amount_minor THEN
      RAISE EXCEPTION 'Issued OpenCommerce Quote permits status-only accepted/rejected transition';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft' AND NEW.status IN ('needs_merchant_review', 'issued', 'rejected')) OR
      (OLD.status = 'needs_merchant_review' AND NEW.status IN ('issued', 'rejected'))
    ) OR content_changed OR NEW.total_amount_minor IS DISTINCT FROM OLD.total_amount_minor THEN
      RAISE EXCEPTION 'Invalid OpenCommerce Quote lifecycle transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_quotes_guard_update ON opencommerce_quotes;
CREATE TRIGGER opencommerce_quotes_guard_update
BEFORE UPDATE ON opencommerce_quotes
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_quote_update();

CREATE OR REPLACE FUNCTION opencommerce_reject_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'OpenCommerce Events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_events_append_only ON opencommerce_events;
CREATE TRIGGER opencommerce_events_append_only
BEFORE UPDATE OR DELETE ON opencommerce_events
FOR EACH ROW EXECUTE FUNCTION opencommerce_reject_event_mutation();
