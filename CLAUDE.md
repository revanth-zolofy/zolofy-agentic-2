# Claude Code working agreement

This file governs Claude Code work in this repository. Keep task context small: read
the canonical documents below, then only the repo skill relevant to the task.

## Read first

1. `CURRENT_STATE.md` — factual source for what exists now.
2. `ARCHITECTURE.md` — system boundaries and the current two-engine split.
3. `ROADMAP.md` — planned work; never treat it as shipped capability.
4. The relevant note under `skills/`.

If documentation disagrees about present behavior, `CURRENT_STATE.md` wins. Verify
fast-moving details in code before relying on them.

## Non-negotiable invariants

- OpenCommerce Core is the authority layer. Protocols such as MCP, UCP and future
  transports are adapters at the edges.
- AI may interpret intent and propose values. It may not authoritatively determine
  price, availability, merchant policy, supported configuration or authorization.
- Commercial money uses integer minor units at boundaries and `BigInt` for Core
  arithmetic. Never use floating-point arithmetic for commercial values.
- Preserve deterministic contract hashing, publication review, immutable issued
  artifacts, idempotency and fail-closed verification.
- Keep `packages/opencommerce-core` pure: no I/O, clock, datastore, network,
  environment access or provider-specific behavior.
- Presentation data stays outside the commerce contract and must not affect its hash.
- Vertical selection is authoring-time metadata. Runtime resolution, sessions,
  mandates and execution must not branch on `primary_vertical`.
- Production authority must be durable. In-memory repositories are test helpers, not
  production fallbacks.

## Work rules

- Inspect `git status` and relevant diffs before editing. Preserve unrelated work.
- Do not change secrets, deploy, run destructive database operations or weaken the
  disposable-test-database guard without explicit approval.
- Keep capability claims exact: distinguish working, in development, mock/reference
  and planned behavior.
- Update `CURRENT_STATE.md` and the affected canonical document with meaningful
  architecture changes.
- Run the smallest relevant checks first, then the broader suite warranted by risk.
- Do not commit unless the task explicitly asks for a commit.

## Repo skills

- `skills/core-architecture.md` — authority, determinism and product boundaries.
- `skills/repo-navigation.md` — source map, routes and canonical documentation.
- `skills/testing.md` — test selection and database safety.
- `skills/release-safety.md` — migrations, secrets, deploys and irreversible actions.
