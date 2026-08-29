# Architecture

How Zolofy is built today. For what is *finished* versus in progress or mocked, see
[`CURRENT_STATE.md`](CURRENT_STATE.md) — this document describes structure, not status.

---

## The core philosophy

**Zolofy should not require either the buyer agent or the merchant system to belong to
a particular protocol ecosystem.**

Agent protocols are moving quickly and will keep moving. A buyer agent might arrive
over MCP today and something else in eighteen months; a merchant might execute through
a checkout API, a booking system or a dispatch queue. If the authority artifact were
defined in terms of the transport that produced it, every protocol shift would
invalidate every previously issued offer.

So the artifact is deliberately independent of the interface. A signed mandate is a
self-contained claim — canonical body, digest, signature, validity window — that can be
verified by anyone holding the public key, with no call back to Zolofy and no knowledge
of how it was requested. Transports become adapters at the edges; the thing in the
middle stays stable.

That is the whole design. Everything below serves it.

---

## 1. Buyer-side agents

Claude, Gemini, ChatGPT, OpenClaw and others. Zolofy assumes nothing about which agent
is calling and holds no agent-specific logic.

What an agent is trusted to do: interpret language, extract candidate values, ask
clarifying questions, explain merchant options.

What an agent is **never** trusted to do: decide a price, assert availability, invent a
policy, or authorise anything. Those are merchant facts, and the boundary is enforced
structurally rather than by instruction — see §3.

## 2. Agent interface

**MCP today.** JSON-RPC 2.0 at `POST /api/mcp`, tool discovery at `/api/mcp/tools`, no
SDK. Six tools; see [`README.md`](README.md) for the table and
[`docs/agent-integration.md`](docs/agent-integration.md) for the wire format.

**Protocol adapters over time.** The interface layer is intentionally thin — it
validates a tool call and hands structured arguments inward. Adding a protocol should
mean adding an adapter, not touching the authority layer.
[`docs/protocols.md`](docs/protocols.md) states precisely how Zolofy relates to MCP,
UCP, AP2 and A2A, and is careful to distinguish *aligned with* from *supported by*.

## 3. Zolofy authority layer

Where a request stops being a conversation and becomes a commercial claim.

**Intent normalisation.** Free-text intent is reduced to values for variables the
merchant declared. A value that is not declared, is the wrong type, or falls outside
its bounds is rejected and reported — never coerced.

**Merchant catalog.** What exists, what may be asked, which answers are legal, and what
each thing costs. Authored in Merchant Lab; see [`docs/merchant-lab.md`](docs/merchant-lab.md).

**Deterministic CPQ.** Bounds validated → constants injected → merchant formula
evaluated → amount in integer minor units. No floating-point money, no model
arithmetic. The same inputs against the same definition always produce the same amount,
which is the property that makes a signature worth anything.

**Policy evaluation.** Intended home for standing authority ("dispatch under AED 500
without asking me"). Today `approval_source` is carried on the artifact but not
evaluated — see `CURRENT_STATE.md`.

**Artifact generation.** Canonicalise the body, hash it, sign it, open a validity
window. §4.

### Two engines

This repository contains **two implementations of the authority layer**, and the
distinction is load-bearing:

| | Convex CPQ | OpenCommerce Core |
|---|---|---|
| Location | `convex/`, `app/api/mcp/` | `packages/opencommerce-core/`, `app/opencommerce/_server/` |
| Store | Convex | PostgreSQL |
| Reached by MCP | **yes** | no |
| Contract hash | no | yes |
| Authority gate | no | yes |

**Core** is the stricter design. A `CommerceContractV0` is content-addressed: its
identity is a SHA-256 over a canonical projection of exactly its commercial content
(`packages/opencommerce-core/src/canonical/commercial-content.ts`). The same projection
feeds the publication authority gate, so it is structurally impossible for a value to
influence commerce yet escape review. Every value carries a `ReviewState`, and a
contract cannot be published while anything commercially influential is still
`extracted` — which is what stops a scraped price becoming a merchant promise.

Presentation — display names, logos, product photography — is stored **outside** the
contract entirely (`opencommerce_merchant_profiles`), so changing an image cannot move
a contract hash or require an authority review.

Vertical definitions sit one layer above Core. `primary_vertical` and capability-pack
identifiers are open application metadata stored with the merchant profile; they shape onboarding
and configuration suggestions only. Lodging, Food and Shopping are the initial registry entries,
not Core enums. Resolution, Sessions, Mandates, policy and execution never branch on them.

**Convex** is the earlier engine and has none of that: no hash, no review state, no
publication gate. It is what the live MCP tools call.

**Consequence, stated plainly:** the agent-facing surface today bypasses the trust
machinery this project is architecturally about. Both engines sign with RS256 and both
evaluate merchant-owned formulas, so what the agent gets is deterministic and
verifiable — but it is not backed by a content-addressed contract or an authority gate.
Bringing MCP onto Core is the largest open item in [`ROADMAP.md`](ROADMAP.md).

## 4. Signed artifacts

Four distinct things, not four names for one thing:

```text
Intent
  ↓
Resolved Offer          ephemeral, priced, not yet authorised
  ↓
Signed Mandate /        authority to transact, bounded in time
Work Order
  ↓
Policy Authority        who permitted this, and under what standing rule
  ↓
Execution
  ↓
Trace / Receipt         what actually happened
```

Each carries a stable ID, a canonical body, a SHA-256 digest, an RS256 signature and a
validity window. [`docs/artifacts.md`](docs/artifacts.md) is the normative definition —
field semantics, lifecycle states, supersession, correlation handles.

A **Commerce Trace** is the interesting one: it signs a cart body prepared by *another*
provider's agent. Zolofy holds no credentials for that provider and executes nothing
there; it creates a verifiable approval boundary immediately before checkout. That is
the shape of interoperating with commerce systems that have not adopted anything.

## 5. Execution adapters

Checkout, booking, dispatch, provider handoff. An adapter's job is to take a valid
mandate, attempt the real-world action exactly once, and report an outcome that can be
reconciled — including the in-doubt case where the adapter cannot tell whether the
action happened.

Core models this properly: execution attempts are persisted, idempotent per operation
key, and reconcilable. **No real provider is connected on either engine today.**
`dispatch_work_order` returns a hardcoded provider and ETA.

## 6. Verification

An artifact is verifiable by anyone, offline:

1. **Hash** — recompute SHA-256 over the canonical body; compare to the declared digest.
   Canonicalisation is specified so two implementations agree byte-for-byte.
2. **Signature** — verify RS256 against the public key from `/.well-known/ucp-keys`.
3. **Validity** — check the window. Currently 900 seconds from issue.
4. **Lifecycle state** — `active` / `consumed` / `expired`. Consumption is
   single-use; a replayed mandate is refused.
5. **Independent verification** — steps 1–3 need only the artifact and the published
   JWKS. No call to Zolofy, no shared secret, no availability dependency. A packaged
   verifier does not exist yet; the algorithm is documented in
   [`docs/artifacts.md`](docs/artifacts.md).

Verification failing closed is the point: a malformed, expired, tampered or already-
consumed artifact is refused rather than downgraded.

---

## Repository layout

```text
app/api/mcp/            MCP server + tool implementations (Convex-backed)
app/app/[slug]/         Merchant Lab (canonical, Core-backed)
app/vibe/[slug]/        Vibe Shopping buyer surface
app/opencommerce/       Core application layer, server + client
convex/                 Convex schema, CPQ engine, UCP profile
packages/opencommerce-core/   Pure runtime: contract, resolver, quote, mandate
db/migrations/          PostgreSQL schema, applied in filename order
docs/                   Canonical documentation
skills/                 Focused repository guidance for coding agents
```

`packages/opencommerce-core` is pure and dependency-free by enforced test: no I/O, no
clock, no datastore, and a boundary test that fails if a forbidden dependency is
imported. Everything non-deterministic is injected.

## Canonical routes

| Route | Surface |
|---|---|
| `/` | Public homepage |
| `/create` | Merchant onboarding |
| `/app/[merchantSlug]` | Merchant Lab |
| `/vibe/[merchantSlug]` | Vibe Shopping |
| `/opencommerce` | Public explanation of the runtime |
| `/walkthrough` | Technical proof |
| `/q/[sessionId]` | Session / authorisation surface |
| `/api/mcp` | Agent interface |

Frozen — do not extend or link: `/merchant-lab`, `/opencommerce/[merchantSlug]`,
`/c/[merchantSlug]`, `/pilot/*`.

## Related documents

- [`packages/opencommerce-core/README.md`](packages/opencommerce-core/README.md) — Core internals
- [`docs/opencommerce-persistence.md`](docs/opencommerce-persistence.md) — schema, migrations, env
- [`AGENTS.md`](AGENTS.md) — concise Codex working agreement
- [`CLAUDE.md`](CLAUDE.md) — concise Claude Code working agreement
- [`skills/`](skills/) — reusable repo architecture, navigation, testing and release guidance
