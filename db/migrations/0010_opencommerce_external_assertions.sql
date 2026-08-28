CREATE TABLE IF NOT EXISTS opencommerce_external_assertions (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  assertion_id text NOT NULL CHECK (length(assertion_id) BETWEEN 1 AND 256),
  session_id text NOT NULL CHECK (length(session_id) BETWEEN 1 AND 256),
  provider text NOT NULL CHECK (length(btrim(provider)) BETWEEN 1 AND 256),
  assertion_type text NOT NULL CHECK (length(btrim(assertion_type)) BETWEEN 1 AND 256),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  payload_digest text NOT NULL CHECK (payload_digest ~ '^sha256:[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL,
  provider_asserted_at timestamptz,
  valid_until timestamptz,
  supersedes_assertion_id text CHECK (length(supersedes_assertion_id) BETWEEN 1 AND 256),
  stored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, assertion_id),
  FOREIGN KEY (merchant_id, session_id)
    REFERENCES opencommerce_sessions (merchant_id, session_id),
  CHECK (valid_until IS NULL OR valid_until > received_at),
  CHECK (supersedes_assertion_id IS NULL OR supersedes_assertion_id <> assertion_id),
  UNIQUE (merchant_id, assertion_id, session_id),
  FOREIGN KEY (merchant_id, supersedes_assertion_id, session_id)
    REFERENCES opencommerce_external_assertions (merchant_id, assertion_id, session_id)
);

CREATE INDEX IF NOT EXISTS opencommerce_external_assertions_session
  ON opencommerce_external_assertions (merchant_id, session_id, received_at);

CREATE INDEX IF NOT EXISTS opencommerce_external_assertions_validity
  ON opencommerce_external_assertions (merchant_id, valid_until);

CREATE OR REPLACE FUNCTION opencommerce_guard_external_assertion_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'OpenCommerce external assertions are immutable';
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_external_assertions_immutable ON opencommerce_external_assertions;
CREATE TRIGGER opencommerce_external_assertions_immutable
BEFORE UPDATE OR DELETE ON opencommerce_external_assertions
FOR EACH ROW EXECUTE FUNCTION opencommerce_guard_external_assertion_update();
