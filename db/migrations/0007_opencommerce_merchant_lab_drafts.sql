-- Merchant Lab authoring drafts.
--
-- A durable, server-side authoring surface, deliberately separate from
-- `opencommerce_contracts`: a draft here is mutable and holds no runtime
-- authority by itself. It becomes commerce only when compiled, hashed and
-- published into a new immutable `opencommerce_contracts` row through the
-- existing publication path — this table changes nothing about how Core
-- validates, hashes or authorizes a Contract.
--
-- Exactly one OPEN draft is allowed per (merchant, contract lineage) at a
-- time, mirroring the existing "one published Contract per merchant" partial
-- index below it. Publishing a draft flips its status to 'published' and
-- records which version it became; a merchant who wants to keep editing
-- after that gets a new draft row, not a reopened old one.

CREATE TABLE IF NOT EXISTS opencommerce_merchant_lab_drafts (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  draft_id text NOT NULL CHECK (length(draft_id) BETWEEN 1 AND 256),
  contract_id text NOT NULL CHECK (length(contract_id) BETWEEN 1 AND 256),
  -- The published version this draft was derived from, if any. Null for a
  -- draft authoring a brand new contract lineage with nothing published yet.
  base_version integer CHECK (base_version IS NULL OR base_version > 0),
  base_contract_hash text CHECK (base_contract_hash IS NULL OR base_contract_hash ~ '^sha256:[0-9a-f]{64}$'),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  -- Optimistic concurrency: every save increments this. A save whose caller
  -- does not name the current revision is rejected, so two open tabs cannot
  -- silently overwrite each other's edits.
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'published', 'abandoned')),
  -- Set once, when this exact draft is what got published.
  published_version integer CHECK (published_version IS NULL OR published_version > 0),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, draft_id),
  CHECK (document->>'contract_id' = contract_id),
  CHECK ((status = 'published') = (published_version IS NOT NULL)),
  CHECK ((status = 'published') = (published_at IS NOT NULL))
);

-- At most one OPEN draft per contract lineage. A published or abandoned
-- draft is history, not a live editing surface, so it is excluded.
CREATE UNIQUE INDEX IF NOT EXISTS opencommerce_merchant_lab_drafts_one_open
  ON opencommerce_merchant_lab_drafts (merchant_id, contract_id)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS opencommerce_merchant_lab_drafts_merchant
  ON opencommerce_merchant_lab_drafts (merchant_id, updated_at DESC);
