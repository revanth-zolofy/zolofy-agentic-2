-- Merchant Business Profile — how a merchant's commerce is PRESENTED.
--
-- Deliberately a separate table from `opencommerce_contracts`, and
-- deliberately outside the Contract entirely.
--
-- A Commerce Contract answers "what can be sold, at what price, under which
-- rules". Its identity is a hash over exactly that commercial content
-- (packages/opencommerce-core/src/canonical/commercial-content.ts), and it
-- is immutable once published. A display name, a logo, a cover image or a
-- product photo answers a different question — "how is this shown to a
-- buyer" — and changing one must not mint a new commercial identity, must
-- not require a publish, and must never be able to influence a resolved
-- price. So presentation lives here, mutable and versionless.
--
-- One row per merchant. `document` holds the whole profile as JSON rather
-- than a column per field, matching `opencommerce_merchant_lab_drafts`:
-- presentation metadata is expected to grow, and none of it is ever queried
-- across merchants — every read is scoped to a single merchant_id.
--
-- `document.vibe_enabled` is what makes /vibe/[merchantSlug] public. It is
-- part of the profile rather than a column because it is the same kind of
-- fact as the rest of this table: a merchant decision about presentation
-- and distribution, not about commerce. It defaults to false, so publishing
-- commerce is never by itself enough to expose a buyer-facing surface.

CREATE TABLE IF NOT EXISTS opencommerce_merchant_profiles (
  merchant_id text PRIMARY KEY REFERENCES opencommerce_merchants (merchant_id),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  -- Bumped on every save. Not used for optimistic concurrency the way a
  -- draft revision is: a profile is small, single-writer in practice, and
  -- last-write-wins is the honest semantic for it. Kept so a caller can
  -- tell whether what it holds is stale.
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Vibe Shopping is either on or off; nothing else is a legal value, and a
  -- missing flag is not "probably enabled".
  CHECK (document->>'vibe_enabled' IN ('true', 'false'))
);
