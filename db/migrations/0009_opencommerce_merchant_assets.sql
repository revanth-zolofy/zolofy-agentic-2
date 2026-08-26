-- Merchant-uploaded media, content-addressed.
--
-- Presentation only, and therefore deliberately the same category of data
-- as `opencommerce_merchant_profiles` (migration 0008): nothing stored here
-- can enter a Commerce Contract, a contract hash, or the publication
-- authority gate. A profile row points at these assets by URL; this table
-- holds the bytes behind those URLs.
--
-- CONTENT-ADDRESSED. `asset_id` is `sha256:<hex>` over the exact bytes, so
-- an id is a claim about content rather than a name: re-uploading the same
-- image is idempotent, a stored asset cannot silently change underneath the
-- URL that references it, and the serving route can therefore mark every
-- response immutable and cache it forever.
--
-- SCOPED BY MERCHANT, on purpose. The primary key is (merchant_id,
-- asset_id) rather than asset_id alone, so two merchants who upload the
-- same file get two rows. That costs a little duplication and buys real
-- tenancy isolation: knowing a hash is not enough to read another
-- merchant's asset, because every read is scoped to a merchant_id the
-- caller had to name.
--
-- STORAGE DRIVER SEAM. `bytes` is nullable because this table also serves
-- as the metadata index for drivers that keep bytes elsewhere (a CDN blob
-- store). The Postgres driver writes bytes here; an external driver writes
-- NULL and stores `external_url`. Exactly one of the two is present, which
-- the CHECK enforces -- so a row can never be ambiguous about where its
-- bytes actually live. See app/opencommerce/_server/asset-storage.ts.

CREATE TABLE IF NOT EXISTS opencommerce_merchant_assets (
  merchant_id text NOT NULL REFERENCES opencommerce_merchants (merchant_id),
  asset_id text NOT NULL CHECK (asset_id ~ '^sha256:[0-9a-f]{64}$'),
  -- Narrow allow-list, enforced at the database as well as the boundary.
  -- SVG is deliberately absent: it is a script-execution vector when served
  -- from an origin, and this origin also serves an authenticated surface.
  mime text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif')),
  byte_length integer NOT NULL CHECK (byte_length > 0 AND byte_length <= 4194304),
  -- Present for the Postgres driver; NULL when an external store holds them.
  bytes bytea,
  -- Present for an external driver; NULL for the Postgres driver.
  external_url text CHECK (external_url IS NULL OR external_url ~ '^https://'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, asset_id),
  -- Exactly one storage location, never both and never neither.
  CHECK ((bytes IS NULL) <> (external_url IS NULL)),
  -- The declared length must match the bytes actually stored, so a
  -- truncated upload cannot present itself as a complete asset.
  CHECK (bytes IS NULL OR octet_length(bytes) = byte_length)
);

CREATE INDEX IF NOT EXISTS opencommerce_merchant_assets_merchant
  ON opencommerce_merchant_assets (merchant_id, created_at DESC);
