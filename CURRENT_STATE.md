# Current state

**Last updated: 2026-08-25.**

This file records what is *actually built*, verified against the running code and the
live deployment on the date above — not what is designed, planned or aspired to.
Every ✓ below was checked; how it was checked is stated where it is not obvious.

If you are evaluating this repository, read this file before any other. Where another
document disagrees with this one, this one is right and the other is stale.

---

## The one thing to understand first

**There are two independent commerce engines in this repository, and only one of them
is reachable by agents today.**

| | Convex CPQ | OpenCommerce Core |
|---|---|---|
| Where | `convex/`, `app/api/mcp/` | `packages/opencommerce-core/`, `app/opencommerce/_server/` |
| Store | Convex | PostgreSQL |
| Reached by | **the live MCP server** | Merchant Lab UI, Vibe Shopping |
| Authoring UI | `/merchant-lab` (frozen) | `/app/[merchantSlug]` (canonical) |
| Contract hash | no | yes |
| Merchant authority gate | no | yes |
| Signed mandates | yes (RS256) | yes (RS256) |

The agent-facing MCP surface calls the **Convex** engine. The trust machinery this
project is architecturally about — content-hashed contracts, the extracted/confirmed
review gate, publication authority — lives in **Core**, and no MCP tool reaches it.

Closing that gap is the single largest piece of outstanding work. It is tracked in
[`ROADMAP.md`](ROADMAP.md) and described in [`ARCHITECTURE.md`](ARCHITECTURE.md).
Nothing in this repository should describe the two as one system.

---

## Working

Verified live against `https://www.zolofy.co` on 2026-08-25 unless marked *(local)*.

**Agent interface**
- ✓ Public MCP server, JSON-RPC 2.0, protocol `2025-03-26`, `serverInfo: zolofy-mcp 1.0.0`
- ✓ Six tools exposed and callable: `list_products`, `resolve_price`,
  `create_checkout_mandate`, `validate_mandate`, `create_commerce_trace`,
  `dispatch_work_order`
- ✓ Tool discovery over plain HTTP GET at `/api/mcp/tools`
- ✓ CORS open to `*`
- ✓ UCP profile document at `/.well-known/ucp` (`ucp_version 2026-04-08`, `profile dev.ucp`)
- ✓ JWKS at `/.well-known/ucp-keys` — RSA public key served, so a third party can verify
  a Zolofy signature without contacting Zolofy

**Deterministic pricing (Convex engine, behind MCP)**
- ✓ Merchant catalog in Convex (`merchantProducts`): variables with min/max bounds,
  constants, a formula string, currency, category, `developerNote`, `demo_enabled`
- ✓ Bounds validated before evaluation; out-of-range input is refused, not clamped
- ✓ Formula evaluated server-side (`expr-eval`); the model never computes a price
- ✓ `demo_enabled` gates which catalog rows the demo surfaces may show

**Signed artifacts**
- ✓ SHA-256 digest over a canonical body
- ✓ RS256 signature
- ✓ 900-second (15-minute) validity window
- ✓ `validate_mandate` re-verifies digest, signature and expiry
- ✓ `create_commerce_trace` signs a cart body prepared by *another* provider's agent,
  producing an approval boundary before checkout

**OpenCommerce Core (not agent-reachable)** *(local)*
- ✓ Pure, zero-I/O core package with 371 passing tests
- ✓ Content-addressed contract hash over a canonical commercial projection
- ✓ Publication authority gate: a contract cannot go `draft → published` while any
  commercially influential value is unconfirmed
- ✓ Deterministic resolver → Quote → Session → Mandate → Execution lifecycle
- ✓ PostgreSQL persistence with immutability triggers and durable idempotency receipts
- ✓ Merchant Lab at `/app/[merchantSlug]`: offerings, variables, pricing, rules, tax,
  Business Profile, image upload, Test Resolution, save/publish
- ✓ Vibe Shopping at `/vibe/[merchantSlug]`, gated on published commerce **and** an
  explicit per-merchant toggle
- ✓ The buyer can revise their request directly — take back any value, or undo the
  last change — and every revision re-resolves server-side through the published
  contract. The resolved offer itself has no edit affordance: line items are a
  consequence of the merchant's rules, not buyer-editable state
- ✓ Presentation (names, images, branding) provably cannot enter a contract hash
- ✓ Application-layer vertical registry with Lodging, Food and Shopping onboarding choices;
  primary vertical and capability packs persist as mutable merchant metadata and do not enter
  Core resolution, Quotes, Sessions, Mandates or execution

## In development

- ◐ **Signed work-order abstraction.** `dispatch_work_order` exists and returns a
  well-formed response, but see *Reference / mock* below — the artifact is not yet a
  distinct signed type.
- ◐ **Standing policy engine.** `approval_source` is accepted as a string
  (`standing_policy` / `explicit_user_confirmation`) and echoed back. No policy is
  stored, evaluated or enforced.
- ◐ **Bringing MCP onto Core.** No adapter exists yet.
- ◐ **Independent verifier package.** The JWKS is published and verification is
  possible by hand; there is no packaged verifier.

## Reference / mock

Listed so nobody mistakes a demonstration for a capability.

- ○ **`dispatch_work_order` is entirely simulated.** It returns a random
  `dispatch_id`, a hardcoded provider (`Dubai Home Services`), and a fixed
  `eta_minutes: 25`. It makes no network call, contacts no provider, persists
  nothing, and its only real side effect is marking the originating trace consumed.
- ○ **HostOps** is a set of demo UI components (`app/demo/components/HostOps.tsx`),
  not a product or an integration.
- ○ **Technician assignment and service ETA** are literal constants in the mock above.
- ○ **Execution adapters in Core** use a mock adapter; no real payment or booking
  provider is connected on either engine.
- ○ **Availability** has no primitive in Core. No inventory source is connected.

## Planned

Not started. See [`ROADMAP.md`](ROADMAP.md).

- ○ Protocol adapters beyond MCP
- ○ Provider registry
- ○ Artifact supersession and lifecycle transitions beyond the current mandate states
- ○ Generalised verification SDK

---

## Known problems

Real defects found while auditing, not hypotheticals.

1. **The documented MCP endpoint 307-redirects.** `https://zolofy.co/api/mcp` returns
   `307 → https://www.zolofy.co/api/mcp`. Many MCP clients do not follow a redirect on
   `POST`. The canonical host is **`www.zolofy.co`**. The `/.well-known/ucp` document
   still advertises the apex and should be corrected.
2. **The MCP server is unauthenticated.** Any caller can list the catalog, resolve
   prices and mint signed mandates. Acceptable for a preview; not for production.
3. **Two engines, one product story** — see above.
4. **`ephemeral_skus`** is the Convex table name for what this documentation now calls
   an *Ephemeral Offer*. The schema has not been renamed; the term has.

---

## Keeping this file true

The repository documents the current implementation, not the historical evolution of
the idea. Git history preserves superseded material; active documentation stays
current.

Every meaningful architecture change updates this file **and** whichever canonical
technical document it affects, in the same pull request. A change that leaves this
file stale is not finished.
