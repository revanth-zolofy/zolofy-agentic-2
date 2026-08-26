# Demos and proofs

What has actually been demonstrated, and precisely which parts were real.

The distinction this page exists to preserve:

- A **proof** exercises the real path end to end against a real external system.
- A **reference execution** exercises the real path up to the boundary, then stops at
  a mock.

Both are useful. Conflating them is not, so each demo below states exactly where the
real part ends. Being explicit about the seam makes the architecture more credible,
not less — an unmarked mock discovered later costs far more trust than a labelled one.

Status legend matches [`../CURRENT_STATE.md`](../CURRENT_STATE.md): ✓ real · ○ mocked.

---

## Swiggy Instamart × Zolofy

**A proof.** Two MCP servers used together in Claude Desktop: a Swiggy Instamart MCP
that assembles a cart from natural language, and the Zolofy MCP that signs that cart
into a verifiable commerce trace before checkout.

| | |
|---|---|
| ✓ | Real external commerce MCP (Swiggy Instamart) |
| ✓ | Real authenticated user session |
| ✓ | Real cart, assembled from natural-language intent |
| ✓ | Real checkout |
| ✓ | Real order placed |
| ✓ | Zolofy signed the pre-checkout commerce trace (RS256, SHA-256 digest, 15-min window) |
| ○ | **Swiggy does not verify the Zolofy artifact** |

**What it proves.** The execution-versus-verification split works against a commerce
system that has never heard of Zolofy. Provider MCPs execute; Zolofy signs the boundary
the user is about to approve. No integration on the provider side was required to
produce a verifiable record of exactly what the buyer approved, at what total, at what
moment.

**What it does not prove.** That anyone consumes that record. Swiggy neither receives
nor checks the trace — its value today is as independent evidence held by the buyer's
side, not as a gate on the provider's side. The full loop closes only when an executor
verifies before acting.

**Also true:** Zolofy processes no payment, stores no provider credentials, calls no
checkout, and claims no Swiggy partnership.

Setup: [`claude-desktop-swiggy-zolofy-demo.md`](claude-desktop-swiggy-zolofy-demo.md).

---

## HostOps — property maintenance dispatch

**A reference execution.** Real all the way through pricing, signing and approval —
then a mock at the provider boundary.

| | |
|---|---|
| ✓ | Real Merchant Lab product (Convex catalog, not a fixture) |
| ✓ | Real deterministic CPQ — bounds validated, merchant formula evaluated server-side |
| ✓ | Real Zolofy signing (RS256, SHA-256 digest, validity window) |
| ✓ | Real `approval_source` plumbing (`standing_policy` / `explicit_user_confirmation`) |
| ○ | **Provider dispatch is simulated** |
| ○ | **No plumber, technician or provider is contacted** |
| ○ | **No payment is taken** |
| ○ | Technician assignment is a constant: provider `Dubai Home Services` |
| ○ | Service ETA is a constant: `25` minutes |
| ○ | No policy is stored or evaluated — `approval_source` is recorded, not enforced |

**Where the seam is, exactly.** `dispatchWorkOrderImpl` in `app/api/mcp/_tools.ts`
generates a random `dispatch_id`, returns the hardcoded provider and ETA above, marks
the originating trace consumed, and returns. It makes no network call and persists no
dispatch record.

**What it proves.** That a merchant-defined service can be priced deterministically,
signed, and carried to the point of dispatch with an approval source attached — and
that the artifact arriving at a provider boundary is well-formed and verifiable.

**What it does not prove.** Anything about real provider integration, technician
availability, scheduling, or settlement. The mandate is real; the plumber is not.

---

## Vibe Shopping

**A reference execution**, on the Core engine.

| | |
|---|---|
| ✓ | Renders entirely from one merchant's published Contract + Business Profile |
| ✓ | Deterministic resolution — every price from `resolve()`, never the model |
| ✓ | The conversational model is never shown a price, so it cannot quote one |
| ✓ | Product imagery follows the offering the **resolver** chose, not the conversation |
| ✓ | Creates a real Commerce Session on continue |
| ○ | No payment is taken |
| ○ | No availability source is connected |

**What it proves.** The AI boundary holds structurally rather than by instruction: the
model's projection of the merchant contains no money at all, so quoting a price is not
something it is asked to avoid — it is something it lacks the data to do.

**Note.** Vibe Shopping runs on OpenCommerce Core, which **no MCP tool reaches**. It
demonstrates the stricter engine, not the agent-facing one.

---

## Reading the demo catalog

Demo surfaces read `/api/demo/products`, which calls `listProductsImpl` — the same
function behind the `list_products` MCP tool — and filters to rows with
`demo_enabled: true`.

There is no separate demo catalog and no fixture file. A product in a demo is a real
Merchant Lab row travelling the real pricing path. See
[`merchant-lab.md`](merchant-lab.md).

---

## Try the live server

No install required:

```bash
curl -s -X POST https://www.zolofy.co/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_products","arguments":{}}}'
```

Use `www.zolofy.co` — the apex answers `307` and many MCP clients do not follow
redirects on `POST`.
