# Repository navigation

Use this note when locating the correct implementation surface or documentation.

## Source map

| Path | Responsibility |
|---|---|
| `packages/opencommerce-core/` | Pure contract, resolution and artifact domain logic |
| `app/opencommerce/_server/` | PostgreSQL repositories and application services |
| `app/opencommerce/_lib/` | Web/application boundary adapters |
| `app/api/mcp/` | Live MCP transport, currently backed by Convex |
| `convex/` | Earlier CPQ engine and current live MCP data path |
| `db/migrations/` | Ordered PostgreSQL schema migrations |
| `app/app/[merchantSlug]/` | Canonical Merchant Lab route |
| `app/vibe/[merchantSlug]/` | Canonical buyer-facing Vibe Shopping route |
| `showcase/` | Exported demonstration data, not runtime authority |

## Documentation map

- `CURRENT_STATE.md` is the factual source for shipped, in-development, mock and
  planned behavior.
- `ARCHITECTURE.md` explains boundaries and the two-engine reality.
- `ROADMAP.md` contains intentions only.
- `packages/opencommerce-core/README.md` documents Core mechanics.
- `docs/artifacts.md`, `docs/protocols.md`, `docs/merchant-lab.md`, `docs/demos.md`,
  `docs/agent-integration.md` and `docs/opencommerce-persistence.md` are focused
  technical references.

Do not create historical archive documents. Git history is the archive; active docs
must describe the current system.

## Route discipline

Canonical routes are `/`, `/create`, `/app/[merchantSlug]`, `/vibe/[merchantSlug]`,
`/opencommerce`, `/walkthrough`, `/q/[sessionId]` and `/api/mcp`.

Do not extend or newly link `/merchant-lab`, `/opencommerce/[merchantSlug]`,
`/c/[merchantSlug]` or `/pilot/*`. They are frozen compatibility surfaces.
