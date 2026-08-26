# Aalia Reef — showcase merchant bundle

**Aalia Reef Maldives is a fictional business.** It does not exist, it takes no bookings,
and nobody can arrive at it. It is demonstration data, authored through Merchant Lab to
exercise the product with commerce that is complex enough to be interesting: a villa
selection with occupancy limits and a minimum-stay rule, per-adult and per-child meal
plans, and optional extras that are only available with certain villas.

The `website_url` in the profile is `https://example.com` for the same reason.

## What is in this bundle

| | |
|---|---|
| `showcase.json` | Manifest: merchant, Business Profile, published Commerce Contract, open Merchant Lab draft, asset metadata |
| `assets/<sha256>.png` | Image bytes, named by the SHA-256 of their own content |

Specifically: the merchant row, the Business Profile (display name, location, description,
accent colour, `vibe_enabled`, and the logo / cover / offering image URLs), the single
**published** Commerce Contract with its exact version, hash and document, the single
**open** authoring draft, and the five image assets those documents actually reference.

## What is deliberately not in it

**No credentials of any kind.** No passwords, no API keys, no signing key, no
`DATABASE_URL`, no connection string, no buyer authorization grant or grant digest. The
exporter walks every document in the bundle and refuses to write one if it finds a
credential-shaped key, so this stays true if the schema changes.

**No transactional state.** No Commerce Sessions, Quotes, Mandates, Executions, Commerce
Trace events or idempotency receipts. A production Commerce Trace has to begin empty —
importing a test database's evidence would make the ledger describe transactions this
business never performed.

**No personal data.** There are no buyers, no users and no accounts in this bundle,
because the tables it reads from do not contain any.

Also excluded, as authoring history rather than runtime data: archived contract versions
and previously-published draft rows. Nothing reads them at runtime; the resolver only ever
sees the published contract.

## Regenerating and restoring

See "Moving the showcase merchant to a fresh database" in
[`docs/opencommerce-persistence.md`](../../docs/opencommerce-persistence.md).

```bash
npm run showcase:export          # rebuild this bundle from a database
npm run db:opencommerce:migrate  # target database must be migrated first
npm run showcase:import          # idempotent; safe to re-run
```

The importer re-hashes every asset file against its declared id and refuses a bundle whose
bytes do not match, so a corrupted or edited image cannot be imported silently.
