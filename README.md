# Zolofy

**Zolofy is commerce infrastructure for the agentic era.**
It turns buyer intent and merchant-defined rules into deterministic, signed,
policy-bound offers and work orders that agents can safely execute.

```text
Buyer / Personal Agent
        ↓
      Zolofy
 intent → merchant logic → offer/work order
        ↓
 signature + policy + validity
        ↓
Commerce / Service Provider
        ↓
      Execution
```

The agent interprets language. **Merchant-owned logic decides price, availability and
policy.** Zolofy signs the result so that whoever executes it can verify what was
authorised, by whom, and until when — without trusting the agent that produced it.

> **North star.** Zolofy aims to stay compatible across buyer-side agents, seller-side
> systems and evolving commerce protocols by keeping the authority artifact independent
> of the interface used to create or execute it.

---

## Status

**[`CURRENT_STATE.md`](CURRENT_STATE.md) is the factual record of what is built.**
Read it before evaluating anything here. The short version:

- The live MCP server, the deterministic pricing behind it, and RS256 signing **work today**.
- `dispatch_work_order` returns a **simulated** provider response.
- Two commerce engines exist in this repo, and **only the Convex one is agent-reachable**.
  The contract-hash and merchant-authority machinery lives in the other. Closing that
  gap is the largest open piece of work.

---

## Agent interface

MCP over JSON-RPC 2.0. No SDK, no npm package — point any MCP client at the endpoint.

```text
Endpoint    POST https://www.zolofy.co/api/mcp
Discovery   GET  https://www.zolofy.co/api/mcp/tools
UCP profile GET  https://www.zolofy.co/.well-known/ucp
JWKS        GET  https://www.zolofy.co/.well-known/ucp-keys
```

> Use `www.zolofy.co`. The apex `zolofy.co` answers `307` and many MCP clients do not
> follow a redirect on `POST`.

### Tools

| Tool | Does |
|---|---|
| `list_products` | List merchant catalog entries by location / category |
| `resolve_price` | Evaluate merchant formula against bounded variables → deterministic amount |
| `create_checkout_mandate` | Mint a signed, 15-minute mandate for a resolved offer |
| `validate_mandate` | Re-verify digest, signature and validity window |
| `create_commerce_trace` | Sign a cart body prepared by *another* provider's agent |
| `dispatch_work_order` | Dispatch a mandate to a service provider — **simulated today** |

## Merchant Lab

Merchants — not application code — define what can be sold and how it is priced.
Products in the demo surfaces are **not hardcoded fixtures**: they originate in
Merchant Lab and travel the same pricing and signing path an agent uses.

See [`docs/merchant-lab.md`](docs/merchant-lab.md).

## Deterministic CPQ

```text
Variables received
  → Bounds validated
  → Constants injected
  → Formula evaluated
  → Amount to minor units
  → Body hashed (SHA-256)
  → RS256 signed
  → Validity window opened
```

The model never computes an amount. Given the same inputs and the same merchant
definition, the same offer comes out — which is what makes the signature meaningful.

## Signed artifacts

An Ephemeral Offer, a Checkout Mandate, a Signed Work Order and a Commerce Trace are
distinct things with distinct lifetimes. [`docs/artifacts.md`](docs/artifacts.md)
defines each, the transitions between them, and the verification semantics.

## Verification

Every artifact carries a stable ID, a canonical body, a SHA-256 digest, an RS256
signature and a validity window. The public key is published at
`/.well-known/ucp-keys`, so **a third party can verify a Zolofy artifact without
contacting Zolofy**. Verification is a property of the artifact, not a service call.

## Working proofs

Honest about which parts are real. Full detail in [`docs/demos.md`](docs/demos.md).

**Swiggy Instamart** — real external commerce MCP, real authenticated user session,
real cart, real checkout, real order. Zolofy signed the pre-checkout commerce trace.
Swiggy does not verify the Zolofy artifact.

**HostOps** — real Merchant Lab product, real deterministic CPQ, real signing, real
`approval_source` plumbing. Provider dispatch is **mocked**: no plumber is contacted,
no payment is taken, the technician and ETA are constants.

---

## Quickstart

Call the live server — nothing to install:

```bash
curl -s -X POST https://www.zolofy.co/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_products","arguments":{}}}'
```

Run it locally:

```bash
npm install
cp .env.example .env.local   # then fill in DATABASE_URL and the keys you need
npm run db:opencommerce:migrate
npm run dev
```

Tests:

```bash
npm run test:core && npm run test:opencommerce:postgres && npm run test:opencommerce:api
```

The Postgres suites need `OPENCOMMERCE_TEST_DATABASE_URL` pointing at a **disposable**
database — they truncate between cases, and a guard refuses to run if it resolves to
the same database as `DATABASE_URL`. See [`docs/opencommerce-persistence.md`](docs/opencommerce-persistence.md).

## Current limitations

- **The MCP server is unauthenticated.** Anyone can mint a signed mandate.
- **`dispatch_work_order` contacts nobody.** It is a shaped mock.
- **No standing policy is stored or enforced.** `approval_source` is recorded, not evaluated.
- **No payment is taken and no funds move,** on either engine.
- **No availability or inventory source is connected.** Core has no availability primitive.
- **The agent-facing engine has no contract hash or merchant-authority gate.** That
  machinery exists, in the engine MCP does not yet call.
- **One signing key, no rotation story** beyond publishing the current JWKS.

---

## Documentation

| | |
|---|---|
| [`CURRENT_STATE.md`](CURRENT_STATE.md) | What is built, building, mocked, planned |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How the system fits together |
| [`ROADMAP.md`](ROADMAP.md) | What is next, and what it depends on |
| [`docs/artifacts.md`](docs/artifacts.md) | Artifact types, lifecycle, verification |
| [`docs/protocols.md`](docs/protocols.md) | Relationship to MCP, UCP, AP2, A2A |
| [`docs/merchant-lab.md`](docs/merchant-lab.md) | How merchants define commerce |
| [`docs/demos.md`](docs/demos.md) | Proofs, and exactly what is real in each |
| [`docs/agent-integration.md`](docs/agent-integration.md) | Wire-level MCP guide |
| [`docs/opencommerce-persistence.md`](docs/opencommerce-persistence.md) | Schema, migrations, env |
| [`docs/archive/`](docs/archive/) | Superseded material, kept for history |

This repository documents the **current implementation**, not the historical evolution
of the idea. If something reads like a museum label, it belongs in `docs/archive/`.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Licence

Not yet chosen. `package.json` currently declares ISC, but no `LICENSE` file exists —
so despite the description above, **this code is not yet meaningfully open-source**.
Resolving that is the first item in [`ROADMAP.md`](ROADMAP.md).
