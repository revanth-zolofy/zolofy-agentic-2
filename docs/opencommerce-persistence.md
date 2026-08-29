# OpenCommerce PostgreSQL persistence

PR5 stores authoritative Core Contracts, Quotes, and Events in PostgreSQL through server-only Postgres.js repositories. `packages/opencommerce-core` remains datastore-independent and has no runtime dependencies.

## Environment

Set these variables only in the server/runtime environment:

- `DATABASE_URL` — PostgreSQL connection used by the Next.js route handlers and migration command.
- `OPENCOMMERCE_TEST_DATABASE_URL` — disposable, non-production PostgreSQL database used by integration tests.
- `OC_CORE_ADMIN_PASSWORD` — single-operator preview password required by the Contract publication endpoint.

Never expose database credentials through a `NEXT_PUBLIC_*` variable. Missing required server variables fail loudly. Optional pool tuning is available through `OC_DATABASE_MAX_CONNECTIONS` and `OC_DATABASE_IDLE_TIMEOUT_SECONDS`; defaults are deliberately small for Next.js/serverless use.

## Migrations

Run checked-in SQL migrations with:

```bash
npm run db:opencommerce:migrate
```

The command uses `DATABASE_URL`, applies `db/migrations/*.sql` in deterministic filename order, records names and SHA-256 checksums in `opencommerce_schema_migrations`, and is safe to run repeatedly. It fails if an already-applied migration has changed.

`0002_opencommerce_operation_receipts.sql` adds immutable, merchant-scoped completed-operation receipts. Publication and public Quote creation fingerprint their semantically relevant server-validated input with canonical JSON plus SHA-256. A matching replay returns the stored original result without rerunning adaptation or resolution; a different fingerprint for the same merchant/key fails with `IDEMPOTENCY_CONFLICT`. The receipt and domain mutation commit or roll back together.

## Merchant Lab authoring drafts

`0007_opencommerce_merchant_lab_drafts.sql` adds `opencommerce_merchant_lab_drafts`: one mutable
authoring document per (merchant, contract lineage), with optimistic concurrency on `revision` and
a partial unique index allowing exactly one `open` draft per lineage. A draft holds no runtime
authority. It becomes commerce only by being compiled, hashed, validated and published into a new
immutable `opencommerce_contracts` row, in one transaction, through the same repository method every
other publication path uses.

## Business Profile (presentation and authoring metadata)

`0008_opencommerce_merchant_profiles.sql` adds `opencommerce_merchant_profiles`: one mutable row per
merchant holding a JSON document outside the commercial contract lifecycle.

| Field | Meaning |
|---|---|
| `display_name`, `description`, `location`, `website_url` | what a buyer reads |
| `logo_image_url`, `cover_image_url`, `accent_color` | brand identity |
| `offering_media` | offering **item id** -> `{ image_url }` |
| `vibe_enabled` | whether `/vibe/[merchantSlug]` is a public surface |
| `primary_vertical` | onboarding-time Lodging, Food or Shopping classification |
| `capability_packs` | enabled configuration-pack identifiers; additional packs may be enabled later |

Three properties matter, and all three are structural rather than conventional:

1. **Nothing here can reach a Commerce Contract.** The profile is not an input to
   `compileDraftDocument`, so there is no code path by which a photo or a display name could enter
   the hashed commercial preimage (`packages/opencommerce-core/src/canonical/commercial-content.ts`)
   or the publication authority gate that walks the same projection. Saving a profile creates no
   Contract version and moves no `contract_hash`.
2. **Images are keyed by the offering item's stable `id`**, not by name or position, so renaming,
   repricing or reordering an offering never moves its image onto a different one.
3. **`vibe_enabled` defaults to false and is never inferred.** A public buyer surface requires two
   independent facts -- published commerce *and* an explicit merchant decision to expose it. See
   `readPublicVibeExperience()` in `app/opencommerce/_server/application.ts`, which is the single
   gate shared by the `/vibe/[merchantSlug]` page and all three `/api/opencommerce/vibe/*` routes.
4. **Vertical metadata is not runtime behavior.** `primary_vertical` and `capability_packs` are
   parsed through the application registry and may shape authoring UI, but no resolver, Quote,
   Session, Mandate, policy or execution code reads them.

The profile is read and written through `/api/opencommerce/core/merchants/[merchantId]/profile`
(admin-gated, like every other merchant-control route). The public buyer path only ever *reads*, and
never creates a row.

A merchant with no profile row yet is bootstrapped once, on first admin read, from their published
Contract's non-commercial `metadata` (`merchant_name`, `location`, `tagline`, `hero_image`) so
merchants created by an earlier build or a website import keep the identity they already had. After
that copy, contract metadata is never consulted for presentation again.

## Purging a merchant

`npm run db:opencommerce:purge-merchant -- <slug>` prints what it would delete and changes nothing.
Adding `--confirm` deletes that merchant and all their OpenCommerce rows in one transaction. It is
merchant-agnostic by design: no default slug, no special cases.

Note it briefly disables `opencommerce_operations_immutable` inside that transaction. Operation
receipts are deliberately undeletable at runtime and every receipt has a foreign key to the merchant
row, so a merchant cannot be removed while the guard stands. This is the only place in the codebase
that touches it, DDL is transactional, and any failure restores the trigger.

## Disposable integration testing

`OPENCOMMERCE_TEST_DATABASE_URL` must target a disposable PostgreSQL database capable of DDL, functions, triggers, transactions, rollback, and concurrent connections. Never point it at production.

```bash
npm run test:opencommerce:postgres
npm run test:opencommerce:api
```

The tests truncate only OpenCommerce tables in the configured disposable test database.

## Publish-forward transition

PR5 does not bulk-migrate browser storage:

- Legacy merchant configuration and draft/review UI state remain browser-local temporarily.
- The next explicit Core publication is adapted, validated, hashed, authority-checked, and persisted by the server.
- All new authoritative Core Quotes and Events are PostgreSQL-only.
- Production components do not read or write browser Core repositories and do not fall back to them after a server/database failure.
- Existing `oc:core:v0` Contract/Quote/Event localStorage records are not production authority after PR5. The review-evidence record may remain browser-local because the server independently validates it and performs the authority decision.

## Security limitation

PR5 provides self-hosted, single-operator preview security. Contract publication requires `OC_CORE_ADMIN_PASSWORD`, checked server-side. It does **not** claim hostile multi-tenant merchant-principal isolation and does not add users, organizations, RBAC, sessions, or RLS.

Public Quote creation is intentionally narrow: it loads the current published Contract from PostgreSQL and may create only a non-binding `needs_merchant_review` Quote. It cannot publish Contracts, issue Quotes, take payment, or mint an E-SKU.

## Moving the showcase merchant to a fresh database

The showcase merchant is a real merchant, authored through Merchant Lab, in the test
database. It is not seeded fixture data and there is no code path that recreates it. To
stand it up in a fresh (production) database, its **commerce definition** is exported to a
bundle and imported after migrations.

```bash
# 1. From the database that currently holds the working merchant.
npm run showcase:export                 # writes showcase/aaliareef/
npm run showcase:export -- <slug>       # any other merchant
npm run showcase:export -- <slug> --all-assets   # keep unreferenced assets too

# 2. Against the target database, AFTER migrations have been applied.
npm run db:opencommerce:migrate
npm run showcase:import
```

`showcase/<slug>/showcase.json` is the manifest; `showcase/<slug>/assets/<sha256>.<ext>`
holds the image bytes, named by content hash. The importer re-hashes every file and
refuses a bundle whose bytes do not match their declared id.

**Transferred:** the merchant row (the row's id *is* the public slug, so `/vibe/<slug>`
and `/app/<slug>` are preserved by identity), the Business Profile document including
`vibe_enabled` and every image URL, the single **published** Commerce Contract with its
exact version, hash, document and `created_at`, the single **open** Merchant Lab draft,
and the asset rows the profile/contract/draft actually reference.

**Not transferred, by design and with no flag to override:** Commerce Sessions, Quotes,
buyer authorization grants, Mandates, Executions, Commerce Trace events and idempotency
receipts. A production Commerce Trace begins empty; importing a test database's evidence
would make the ledger describe transactions this business never performed.

**Also not transferred:** archived contract versions and published draft rows. Nothing
reads them at runtime — the resolver only ever sees the published contract — so they are
authoring history belonging to the database that produced them.

Re-running the import is safe. Merchant, assets, contract and draft are all
`ON CONFLICT DO NOTHING`; the profile is upserted because presentation is explicitly
mutable and the bundle is the intended state. The import runs in one transaction, so a
failure leaves no partially-built merchant behind.

A bundle contains commerce definitions and image bytes only. The exporter walks every
exported document and **fails** if it finds a credential-shaped key, so a future schema
change cannot quietly start publishing secrets into a committed file.
