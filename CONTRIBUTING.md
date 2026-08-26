# Contributing

## Read first

1. [`CURRENT_STATE.md`](CURRENT_STATE.md) — what is actually built
2. [`ARCHITECTURE.md`](ARCHITECTURE.md) — how it fits together
3. [`ROADMAP.md`](ROADMAP.md) — what is next and why

`CLAUDE.md` is the working agreement for AI agents operating in this repository. If you
are using one, it will read that file; you do not need to.

> **Note on licensing.** No `LICENSE` file exists yet, so the terms under which
> contributions are accepted are not yet defined. See `ROADMAP.md` item 0.

---

## The documentation rule

**The repository documents the current implementation, not the historical evolution of
the idea.**

Historical material belongs in [`docs/archive/`](docs/archive/) — moved, not deleted.
Something that was true a year ago is worth keeping and is actively harmful sitting
next to something that is true now.

**Every meaningful architecture change updates `CURRENT_STATE.md` and whichever
canonical technical document it affects, in the same pull request.** A change that
leaves those stale is not finished. This is the rule that stops the repo going stale
again; it only works if it is applied every time.

When writing about capability, distinguish:

| Write | When |
|---|---|
| built / working | It runs and you verified it |
| in development | Started, incomplete |
| reference / mock | Shaped correctly, simulated underneath |
| planned | Not started |

And for other people's protocols, use *aligned with*, *designed to interoperate with*,
*maps to*, *adapter planned*. Never *certified*, *officially compliant*, *partnered* or
*supported by* unless it is literally true and you can point at the evidence. See
[`docs/protocols.md`](docs/protocols.md).

---

## Running locally

```bash
npm install
cp .env.example .env.local     # fill in DATABASE_URL and the keys you need
npm run db:opencommerce:migrate
npm run dev
```

`.env.example` documents every variable. The ones that matter most:

- `DATABASE_URL` — PostgreSQL, for OpenCommerce Core
- `OPENCOMMERCE_TEST_DATABASE_URL` — a **separate, disposable** database for tests
- `OC_CORE_ADMIN_PASSWORD` — gates Merchant Lab and every merchant-control route
- `MERCHANT_PRIVATE_KEY` — RS256 signing key. Never commit it; `*.pem` is gitignored

## Tests

```bash
npm run test:core                    # pure runtime, no I/O, fast
npm run test:opencommerce:postgres   # persistence
npm run test:opencommerce:api        # application + routes
npm run typecheck:core
npm run build
```

The Postgres suites **truncate between cases**. A guard in
`app/opencommerce/_server/test-database.ts` refuses to run if
`OPENCOMMERCE_TEST_DATABASE_URL` resolves to the same database as `DATABASE_URL` —
because it used to, and it destroyed working state. Do not defeat that guard.

## Adding merchant commerce

Through `/create` into the Merchant Lab at `/app/[merchantSlug]`. Not by writing a seed
script, and not by adding a fixture: a merchant that exists only in code is not a
demonstration of anything, because the point is that merchants define commerce without
a developer.

`/merchant-lab` is the earlier Convex Merchant Lab. It is frozen — but note it is also
what the live MCP server reads today. See [`docs/merchant-lab.md`](docs/merchant-lab.md).

## Frozen surfaces

Do not extend or link to these: `/merchant-lab`, `/opencommerce/[merchantSlug]`,
`/c/[merchantSlug]`, `/pilot/*`. New work goes through the canonical routes in
[`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## What good change looks like here

**Keep `packages/opencommerce-core` pure.** No I/O, no clock, no datastore, no network.
A boundary test fails the build if a forbidden dependency is imported. Everything
non-deterministic is injected.

**Fail closed.** A malformed, expired, tampered or already-consumed artifact is refused.
Never add a lenient path, a fallback, or a cached answer that lets an unverifiable
artifact through. If an error is being swallowed, that is a bug.

**Never let a model decide commerce.** Prices, availability, policy and authorisation
come from merchant-owned logic. The current design makes this structural rather than
instructed — the model's projection contains no money at all — and that property should
survive your change.

**Presentation stays out of the contract.** Display names, images and branding must not
be able to move a contract hash or trigger an authority review.

**Say what is mocked.** A mock is fine. An unlabelled mock is not.

## Code of conduct

Be precise. Prefer a smaller claim you can defend to a larger one you cannot.
