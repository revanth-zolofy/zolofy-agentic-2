# Testing

Use this note to select verification proportional to a change.

## Commands

| Change area | Minimum relevant checks |
|---|---|
| OpenCommerce Core | `npm run test:core` and `npm run typecheck:core` |
| PostgreSQL repositories or migrations | `npm run test:opencommerce:postgres` |
| OpenCommerce routes/application boundary | `npm run test:opencommerce:api` |
| Convex trust or seed boundary | `npm run test:security` |
| Cross-cutting application/build change | Relevant suites, then `npm run build` |

Also run `git diff --check` for edited text/code. Start narrow for fast feedback, then
broaden based on affected boundaries and risk.

## Database safety

`test:opencommerce:postgres` truncates tables between cases. It requires
`OPENCOMMERCE_TEST_DATABASE_URL` to resolve to a separate disposable database. Never
disable or bypass `app/opencommerce/_server/test-database.ts`, and never substitute
`DATABASE_URL` when the test database is missing.

If the isolated database is unavailable, report the suite as not run and explain why;
do not reinterpret a safety refusal as a test failure and do not point tests at a
shared or production database.

## Evidence

Report the exact commands run and their results. Do not claim unrun checks passed.
Label environmental blocks separately from product failures.
