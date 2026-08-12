CREATE TABLE IF NOT EXISTS opencommerce_operations (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  operation_key text NOT NULL CHECK (length(operation_key) BETWEEN 1 AND 128),
  operation_type text NOT NULL CHECK (length(operation_type) BETWEEN 1 AND 64),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status = 'completed'),
  result_type text NOT NULL CHECK (length(result_type) BETWEEN 1 AND 64),
  result_reference text,
  result_document jsonb NOT NULL CHECK (jsonb_typeof(result_document) IN ('object', 'array')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, operation_key),
  CHECK (completed_at >= created_at)
);

CREATE INDEX IF NOT EXISTS opencommerce_operations_type
  ON opencommerce_operations (merchant_id, operation_type, completed_at DESC);

CREATE OR REPLACE FUNCTION opencommerce_reject_operation_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'OpenCommerce operation receipts are immutable';
END;
$$;

DROP TRIGGER IF EXISTS opencommerce_operations_immutable ON opencommerce_operations;
CREATE TRIGGER opencommerce_operations_immutable
BEFORE UPDATE OR DELETE ON opencommerce_operations
FOR EACH ROW EXECUTE FUNCTION opencommerce_reject_operation_mutation();
