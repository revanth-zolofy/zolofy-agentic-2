# Merchant Lab

Merchant Lab is where commerce is defined. It is a **core product surface**, not an
admin utility — everything an agent can sell, and every price it can quote, originates
here.

The central claim, and it is verifiable:

> **Products shown in demos are not hardcoded application fixtures.** They originate in
> Merchant Lab and pass through the same pricing and signing path available to agents.

`app/api/demo/products/route.ts` calls `listProductsImpl` — *the same function the
`list_products` MCP tool calls*. There is no demo catalog. There is one catalog, and
the demo surfaces are just another client of it.

---

## Two Merchant Labs

This is the confusing part, and pretending otherwise would be dishonest.

| | `/merchant-lab` | `/app/[merchantSlug]` |
|---|---|---|
| Engine | Convex CPQ | OpenCommerce Core |
| Store | Convex | PostgreSQL |
| **Reachable by MCP** | **yes** | no |
| Contract hash | no | yes |
| Authority gate | no | yes |
| Doctrine status | frozen | canonical |

The **canonical** Merchant Lab is `/app/[merchantSlug]`. It is the better design and
where new work goes.

The **agent-reachable** one is `/merchant-lab`. It is marked frozen, yet it is what the
live MCP server and every demo actually read.

That inversion — the frozen surface is the live one — is the clearest symptom of the
two-engine split described in [`../ARCHITECTURE.md`](../ARCHITECTURE.md), and the
reason unifying them is the top roadmap item.

---

## What a merchant defines (Convex engine — agent-reachable)

Fields as they exist in `convex/schema.ts`:

| Field | Meaning |
|---|---|
| `productName`, `storeName`, `storeLocation` | Identity and where it is sold |
| `productCategory`, `subCategory` | Classification; `list_products` filters on it |
| `unit` | What one of it is |
| `baseRate`, `currency` | Starting amount and ISO 4217 currency |
| `variables[]` | Buyer inputs: `name`, `label`, `role`, **`min`**, **`max`**, `hint` |
| `constants` | Merchant-owned values injected at evaluation |
| `formula` | The pricing expression, evaluated server-side |
| `developerNote` | Metadata for whoever integrates against it |
| `demo_enabled` | Whether demo surfaces may show this row |
| `imageUrl` | Presentation |

**Bounds are the safety property.** Every variable declares `min` and `max`. A value
outside them is *refused*, not clamped — so an agent cannot talk its way into a price
the merchant never offered by supplying an extreme quantity.

`demo_enabled` gates visibility on demo surfaces only. It does **not** gate the MCP
tools: `list_products` returns the full catalog.

## What a merchant defines (Core engine — canonical)

Richer, and structurally stricter:

- **Offering types and items** — typed fields, per-item values, stable IDs
- **Variables** — typed buyer inputs with bounds, options and prompts
- **Pricing rules** — a money field multiplied by declared quantity variables. No
  expression language and no free-form formula text: pricing is declarative, so it can
  be inspected and diffed rather than merely executed
- **Rules and constraints** — `require_offering`, `filter_offerings`, `enable_when`
- **Tax treatment**, **policies**, **approval and expiry**
- **Business Profile** — display name, location, description, logo, cover, accent
  colour, per-offering images, and the Vibe Shopping toggle

### Two properties worth knowing

**Presentation cannot reach a contract hash.** Business Profile lives in a separate
table and is not an input to contract compilation. Swapping a photograph mints no
contract version and cannot move a price. This is enforced structurally, and tested.

**Nothing unreviewed can be published.** Every commercially influential value carries a
`ReviewState`. A value proposed by a website import is `extracted` until a human
confirms or edits it, and publication is blocked while any remain. The set of values the
gate walks is *the same projection* that produces the contract hash — so what is
governed and what is hashed cannot drift apart.

---

## The merchant flow (canonical)

```text
/create                     create a workspace
  ↓
/app/[merchantSlug]         define offerings, variables, pricing, rules
  ↓                         fill in Business Profile, upload imagery
Test Resolution             run the real resolver against the draft — nothing persisted
  ↓
Publish                     compile → hash → validate → authority gate → new version
  ↓
Enable Vibe Shopping        an explicit, separate decision
  ↓
/vibe/[merchantSlug]        the buyer surface, rendered from that merchant's own data
```

Publishing and exposing a buyer surface are deliberately **two decisions**. Published
commerce is not automatically public; a merchant can have live, resolvable commerce and
no buyer-facing experience.

**Test Resolution** runs the real deterministic resolver against the unpublished draft
and persists nothing — no quote, no session, no event. A dry run that used different
code would prove nothing.

---

## What Merchant Lab does not do

- **It does not price anything itself.** It defines the rules; the resolver evaluates them.
- **It does not let an AI set a price.** Imported values arrive as proposals and stay
  unpublishable until a human stands behind them.
- **It has no availability or inventory model.** Core has no availability primitive and
  no inventory source is connected.
- **The Convex engine has no review state or authority gate.** Anything authored there
  is publishable immediately — which is precisely why the canonical surface is the
  other one.
