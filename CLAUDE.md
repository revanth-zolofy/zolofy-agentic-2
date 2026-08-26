# CLAUDE.md

This file is the working agreement for AI agents operating in this repository, and the
authoritative source for **product doctrine and implementation decisions**.

One exception, and it matters: **`CURRENT_STATE.md` is authoritative for claims about
what actually exists.** This file describes the locked product model — the thing being
built. `CURRENT_STATE.md` describes what is built. Where they disagree about the present
tense, `CURRENT_STATE.md` wins, and this file should be corrected.

Human-facing documentation was reset on 2026-08-25; superseded material now lives in
`docs/archive/`. See "Legacy documents" at the end.

Last locked: 2026-08-23. This is a locked product model, not a proposal — implement against it.

---

## ZOLOFY

Commerce infrastructure for the agentic era.

**Core thesis:**

> Merchants define commerce.
> Buyers describe intent.
> Zolofy resolves the two.

---

## Product surfaces

Zolofy has three parts. Two are user-facing surfaces; one is the runtime underneath both.

### 1. Merchant Lab

Merchant-facing commerce control plane.

Merchants define offerings, variables, pricing, rules, constraints, policies and approvals — and,
separately from all of that, how their commerce is PRESENTED: business name, description, location,
logo, cover image, offering images, and whether Vibe Shopping is public at all.

It is the single source of truth for everything a buyer sees. There is no second place a merchant's
identity or imagery is configured, and no per-merchant content anywhere in the codebase.

Implemented today at `/app/[merchantSlug]` (`app/app/[merchantSlug]/page.tsx` →
`app/opencommerce/_components/workspace.tsx` → `merchant-lab-editor.tsx`). Server-backed,
Postgres-persisted authoring draft plus a server-backed Business Profile; not browser-local. See
"Current implementation reality" below for what is and is not wired up yet.

### 2. Vibe Shopping

Merchant-deployed buyer-facing conversational commerce experience.

Conversation + live Commerce Canvas. A merchant can link customers from its own website into this
experience.

**Vibe Shopping is NOT:**
- a universal shopping assistant
- a marketplace
- cross-merchant discovery
- a consumer demand aggregator

It is deployed per-merchant, at `/vibe/[merchantSlug]`, and it renders entirely from that one
merchant's own persisted data — see "Current implementation reality".

### 3. OpenCommerce

The runtime underneath both surfaces.

It owns:
- Merchant Commerce Contract
- Commerce Session
- deterministic resolution
- Quote / resolved offer
- merchant approval
- buyer authorization
- signed mandate
- lifecycle
- execution
- Commerce Trace

Lives in `packages/opencommerce-core` (pure, zero-dependency: no I/O, no clock, no datastore) and
`app/opencommerce/_server/` (the Postgres-backed application layer and HTTP routes that wrap it).
Both product surfaces are meant to be clients of this runtime, not separate implementations of it.

---

## AI boundary

AI may interpret intent, extract candidate requirements, clarify ambiguity and explain options.

AI may never invent:
- price
- availability
- merchant policy
- supported configuration
- authorization

Merchant-defined logic determines commercial truth.

This is enforced structurally in `packages/opencommerce-core`, not just as a convention: every
value in a `CommerceContractV0` carries a `ReviewState` (`extracted | confirmed | edited |
rejected`), and `evaluatePublication()` refuses to let a contract move `draft → published` while
any commercially influential leaf is `extracted` or `rejected`. The set of leaves it checks is the
same projection used to build the contract hash — the gate's scope and the contract's commercial
identity cannot drift apart by construction. See `packages/opencommerce-core/README.md` and
`packages/opencommerce-core/src/contract/{trust,publication}.ts`.

The Merchant Lab's authoring layer (`app/opencommerce/_lib/draft-provenance.ts`) extends this same
principle one level earlier, into imported-but-unpublished commerce: a value or a generated
structure proposed by a website import is not merchant authority until the merchant confirms or
edits it, and publication is blocked until they do. This authoring-level review is workflow
metadata only — it is never part of `CommerceContractV0` and never affects a contract hash.

---

## Product law

> The agent can sell.
> It cannot invent commerce.

---

## Vibe Shopping UX law

> The conversation proposes.
> The Commerce Canvas proves.

The buyer-side interface must visibly distinguish model reasoning/preferences from
merchant-authoritative commercial state. A price, an availability claim, or a policy statement on
screen must always be traceable to a merchant-authorized value, never to something the model said.

This is the buyer-facing counterpart to the AI boundary above: the AI boundary is enforced in the
runtime; the UX law is what makes that enforcement visible and legible to the buyer.

---

## Distribution model

Zolofy does not need to own consumer demand.

A resort, leasing company, contractor, SaaS company or other merchant adopts Zolofy and can offer
its customers a merchant-specific Vibe Shopping experience.

The same OpenCommerce definition may later be consumed through:
- Vibe Shopping
- merchant-owned interfaces
- MCP
- UCP
- APIs
- other authorized AI-agent interfaces

---

## Strategic principle

> Don't own the shopper.
> Power the shopping experience.

Complex pricing and customization shouldn't be a barrier to agentic commerce.

---

## Canonical routes

| Route | Surface |
|---|---|
| `/` | Public homepage |
| `/create` | Merchant onboarding |
| `/app/[merchantSlug]` | Merchant Lab |
| `/vibe/[merchantSlug]` | Vibe Shopping |
| `/opencommerce` | Public explanation of the runtime |
| `/walkthrough` | Technical product proof |
| `/q/[sessionId]` | Core session / authorization surface |

**Legacy/frozen — do not extend, do not route new product surfaces through these:**

- `/merchant-lab` — the earlier Convex/CPQ Merchant Lab. Superseded by `/app/[merchantSlug]`.
  Still reachable directly; nothing in current product navigation should link to it.
- `/opencommerce/[merchantSlug]` — the previous Merchant Lab URL. The workspace moved to
  `/app/[merchantSlug]`; this path still renders the same component but nothing should link to it.
- `/c/[merchantSlug]` — the earlier browser-local buyer-facing surface (pre-OpenCommerce). Frozen.
- `/pilot/*` — earlier pilot/preview surface. Frozen.

If you are about to add a link, a nav item, or an onboarding redirect, it must point at a canonical
route, never a legacy one.

---

## Design direction

Zolofy should feel like a high-fidelity enterprise developer/commerce platform.

**Primary accent:** electric purple
**Secondary:** grey/slate

**Merchant Lab:** light operational workspace, clarity-first.

**Vibe Shopping:** light, highly readable split-screen experience. Conversation left. Live
Commerce Canvas right. Subtle motion should explain how conversational changes update commercial
state.

Do not use generic AI gradients, chatbot-heavy aesthetics or consumer-marketplace styling.

This direction **supersedes** `DESIGN.md` (deleted; iOS/glassmorphism system for the legacy Zolly
chat UI) and the route-level guidance in `docs/archive/design-brief-c-and-q-surfaces.md`
(written around `/c` and `/q` as the primary
buyer surfaces, before Vibe Shopping existed as a concept). Both are kept for historical reference
only — see "Legacy documents" below.

---

## Current implementation reality

Grounding the doctrine above in what is actually built, so doctrine and code do not silently
diverge. (Sourced from `.hermes/plans/2026-08-16_145229-north-star-checkpoint.md`, a repo-reality
audit — re-verify before relying on specifics, as this moves fast.)

- **Core's trust/publication gate is real, tested, and enforced server-side**, transactionally, in
  `PostgresContractRepository.publish()`. Not advisory.
- **Core is the resolution authority for exactly one live path today**: server-side Quote creation
  from a published Contract, reached from `pilot-runtime.tsx`'s published-channel flow. Two other,
  independently-built resolution paths still exist and do **not** go through Core:
  - the legacy in-browser resolver (`app/opencommerce/_lib/resolver.ts`) powering `/c/[merchantSlug]`
    and the pre-publish preview path, entirely browser-local, no server round-trip;
  - the Convex CPQ formula engine (`convex/merchantProducts.ts`), which is what the live
    `mcp__zolofy__*` MCP tools (`list_products`, `resolve_price`, `create_checkout_mandate`, etc.)
    actually call. It has no `ReviewState`/provenance concept and no relationship to Core's
    Contract, hash, or trust machinery.

  Treat this as the most consequential gap between doctrine and reality: the literal
  agent-facing MCP surface in this session bypasses the AI boundary's structural enforcement
  entirely. Closing it is a real, scoped piece of future work, not a documentation problem.
- **Vibe Shopping is live at `/vibe/[merchantSlug]`**, with a Commerce Canvas, and it has no
  content of its own. Everything it shows comes from exactly two records belonging to one
  merchant: their published Commerce Contract (what exists, what may be asked, which answers are
  legal, every price) and their Business Profile (name, location, description, logo, cover image,
  accent colour, offering images). There is no demo merchant, no seeded showcase and no
  merchant-specific branch anywhere in the route. A slug is public only when
  `readPublicVibeExperience()` says so, which needs BOTH published commerce and an explicit
  `vibe_enabled` in that merchant's own profile.
- **Presentation is stored outside the Contract, deliberately.**
  `opencommerce_merchant_profiles` (migration 0008, `app/opencommerce/_lib/merchant-profile.ts`)
  holds a merchant's presentation and distribution metadata as a mutable, hashless row. It is not
  an input to `compileDraftDocument`, so there is no code path by which an image or a display name
  could enter a contract hash or the publication authority gate. Saving a profile mints no
  Contract version. Offering images are keyed by the offering item's stable `id`, so they survive
  renames, reprices and reordering. See `docs/opencommerce-persistence.md`.
- **Merchant Lab (`/app/[merchantSlug]`) is live and server-backed**: Business Profile, persisted authoring
  draft, offerings/variables/pricing/rules/tax/approval editors, Test Resolution, Save/Publish
  lifecycle, field-level and structure-level imported-provenance review gating publication. See
  `app/opencommerce/_components/merchant-lab-editor.tsx` and `app/opencommerce/_lib/draft-provenance.ts`.
- **Website import → Merchant Lab is wired**: crawl/extract → review → a persisted server-side
  draft, mapped through the same legacy-contract adapter (`_lib/core-adapter.ts`) that publication
  uses, so import and publish agree about what a rule means. See `_lib/draft-import.ts`.
- **Dev/test database isolation exists**: `app/opencommerce/_server/test-database.ts` refuses to
  run the Postgres test suite against the same database as `DATABASE_URL`. See
  `docs/opencommerce-persistence.md`.

---

## Legacy documents

As of the 2026-08-25 documentation reset, these have been **moved to `docs/archive/`**
rather than left in the root where a reader could mistake them for current material. They
are frozen: not maintained, not corrected, not linked from current documentation except
through `docs/archive/README.md`.

- **`docs/archive/readme-convex-checkout-era.md`** — the former root `README.md`,
  describing the Convex/Zolly CPQ-and-mandate product (formula evaluation, RS256 mandate
  signing, `/testbench`, MCP tools backed by Convex). Predates OpenCommerce, Merchant Lab
  and Vibe Shopping.
- **`docs/archive/idea-strategic-framing.md`** — formerly `IDEA.md`. Early strategic
  framing ("Zolofy = Stainless for agentic commerce"). Superseded by the narrower
  distribution model above ("don't own the shopper").
- **`docs/archive/design-brief-c-and-q-surfaces.md`** — formerly `design-brief.md`. UX
  doctrine written around `/c/[slug]` and `/q/[id]` as the primary buyer surfaces.
  Vibe Shopping is the current design target — see "Design direction" above.
- **`docs/archive/deep-research-report.md`** — long-form market and protocol research.
  Background reading, never documentation.
- **`DESIGN.md`** — deleted before this reset (iOS/glassmorphism system for the legacy
  Zolly chat UI). Superseded by "Design direction" above.
- **`.claude/worktrees/*/CLAUDE.md`** — `CLAUDE.md` files belonging to other worktrees,
  describing unrelated products. Do not treat them as doctrine for work done here.

## Canonical documentation

Human-facing documentation was reset on 2026-08-25. The canonical set is now:

- **`CURRENT_STATE.md`** — what is actually built, building, mocked and planned. It is
  the factual spine; where any document disagrees with it, it wins. **Every meaningful
  architecture change must update it in the same PR.**
- **`README.md`** — what Zolofy is, in five minutes.
- **`ARCHITECTURE.md`** — the system, including the two-engine split.
- **`ROADMAP.md`** — intentions only, never written as capabilities.
- **`docs/artifacts.md`**, **`docs/protocols.md`**, **`docs/merchant-lab.md`**,
  **`docs/demos.md`** — the deeper technical set.
- **`packages/opencommerce-core/README.md`** and **`docs/opencommerce-persistence.md`**
  remain accurate and are not superseded.

This file, `CLAUDE.md`, stays in the root as the working agreement for AI agents. It is
tooling configuration, not user-facing documentation. The product doctrine above remains
authoritative for implementation decisions; `CURRENT_STATE.md` is authoritative for
claims about what exists.

**The documentation rule:** the repository documents the current implementation, not the
historical evolution of the idea. Historical material goes to `docs/archive/`, moved
rather than deleted.

For high-polish UI/interaction work, read and apply:
`.claude/skills/apple-design/SKILL.md`

Use it for motion, interaction physics, spacing, typography, hierarchy and fit-and-finish.
Do not blindly imitate Apple visual styling; apply the principles within Zolofy's own design language.
