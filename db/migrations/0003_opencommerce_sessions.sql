CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_quotes_exact_binding_unique
  ON opencommerce_quotes (merchant_id, quote_id, contract_id, contract_version, contract_hash);

CREATE TABLE IF NOT EXISTS opencommerce_sessions (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  session_id text NOT NULL CHECK (length(session_id) BETWEEN 1 AND 256),
  contract_id text NOT NULL,
  contract_version integer NOT NULL CHECK (contract_version > 0),
  contract_hash text NOT NULL CHECK (contract_hash ~ '^sha256:[0-9a-f]{64}$'),
  intent_snapshot text NOT NULL CHECK (length(intent_snapshot) BETWEEN 1 AND 4096 AND length(btrim(intent_snapshot)) > 0),
  input_snapshot jsonb NOT NULL CHECK (jsonb_typeof(input_snapshot) = 'object'),
  quote_id text,
  state text NOT NULL CHECK (state IN ('resolving', 'open', 'needs_input', 'unresolvable')),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, session_id),
  FOREIGN KEY (merchant_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_contracts (merchant_id, contract_id, version, contract_hash),
  FOREIGN KEY (merchant_id, quote_id, contract_id, contract_version, contract_hash)
    REFERENCES opencommerce_quotes (merchant_id, quote_id, contract_id, contract_version, contract_hash),
  CHECK (updated_at >= created_at),
  CHECK ((state = 'open' AND quote_id IS NOT NULL) OR (state IN ('resolving', 'needs_input', 'unresolvable') AND quote_id IS NULL)),
  CHECK ((document->>'merchant_id') IS NOT DISTINCT FROM merchant_id),
  CHECK ((document->>'session_id') IS NOT DISTINCT FROM session_id),
  CHECK ((document->>'contract_id') IS NOT DISTINCT FROM contract_id),
  CHECK (((document->>'contract_version')::integer) IS NOT DISTINCT FROM contract_version),
  CHECK ((document->>'contract_hash') IS NOT DISTINCT FROM contract_hash),
  CHECK ((document->>'intent_snapshot') IS NOT DISTINCT FROM intent_snapshot),
  CHECK ((document->'input_snapshot') IS NOT DISTINCT FROM input_snapshot),
  CHECK ((document->>'state') IS NOT DISTINCT FROM state),
  CHECK (((document->>'created_at')::timestamptz) IS NOT DISTINCT FROM created_at),
  CHECK (((document->>'updated_at')::timestamptz) IS NOT DISTINCT FROM updated_at),
  CHECK ((document ? 'quote_id') = (quote_id IS NOT NULL)),
  CHECK ((document->>'quote_id') IS NOT DISTINCT FROM quote_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_sessions_quote_unique
  ON opencommerce_sessions (merchant_id, quote_id)
  WHERE quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS opencommerce_sessions_contract
  ON opencommerce_sessions (merchant_id, contract_id, contract_version);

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

DROP TRIGGER IF EXISTS opencommerce_sessions_guard_update ON opencommerce_sessions;
CREATE TRIGGER opencommerce_sessions_guard_update
BEFORE UPDATE ON opencommerce_sessions
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_session_update();

ALTER TABLE opencommerce_events
  ADD COLUMN IF NOT EXISTS session_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'opencommerce_events_session_fkey'
  ) THEN
    ALTER TABLE opencommerce_events
      ADD CONSTRAINT opencommerce_events_session_fkey
      FOREIGN KEY (merchant_id, session_id)
      REFERENCES opencommerce_sessions (merchant_id, session_id);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS opencommerce_events_session_timeline
  ON opencommerce_events (merchant_id, session_id, event_sequence)
  WHERE session_id IS NOT NULL;
