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
