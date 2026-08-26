> **ARCHIVED — not current.** This document is kept for history and is not maintained.
> Links inside it may point at files that have since moved. For the current system see
> [`CURRENT_STATE.md`](../../CURRENT_STATE.md) and [`README.md`](../../README.md).
> Index: [`docs/archive/`](README.md).

# Zolofy

> **Current product direction:** this README predates OpenCommerce, Merchant Lab, and Vibe
> Shopping, and describes the earlier Convex/Zolly checkout system almost exclusively. It has not
> been rewritten yet. **[`CLAUDE.md`](CLAUDE.md) is the authoritative product doctrine** — read it
> first. Everything below is accurate for the legacy system it describes, not for the current
> product model.

Agent checkout for dynamic services.

The LLM extracts intent. Merchant logic handles money. Zolofy signs the checkout object.

Service agents capture demand.  
Zolofy creates the verified offer.  
Agent wallets move money.

Zolofy is open-source infrastructure for non-static agentic commerce. It turns natural-language buyer intent into merchant-verified pricing, ephemeral checkout objects, and signed, time-bound checkout mandates.

## Deterministic Commerce Trace

```text
Variables received
-> Bounds validated
-> Constants injected
-> Formula evaluated
-> Amount to minor units
-> Body hashed
-> RS256 signed
-> Validity window opened
```

This is the core "not a wrapper" proof. Use everywhere.

## Why Zolofy exists

Static commerce starts with SKUs. Dynamic services do not.

Travel, hospitality, property services, events, installations, emergency dispatch, and rentals often need variables before price exists. Dates, duration, distance, tier, quantity, location, urgency, and merchant-specific constraints can all change the final offer.

Agents cannot safely invent price. Zolofy resolves the offer before payment by moving pricing and authorization out of the LLM and into merchant-owned logic.

## How it works

1. Variables received from agent
2. Bounds validated against merchant config
3. Constants injected from merchant definition
4. Formula evaluated deterministically using merchant logic
5. Amount converted to minor units
6. Mandate body hashed with SHA-256
7. Mandate signed with RS256 merchant key
8. Validity window opened with 15-minute TTL

At no point does the LLM calculate or authorize price.

## Proof surface

`/testbench` shows the deterministic commerce trace end to end:

- price hero
- causal trace
- RS256 signature valid
- mandate JSON
- 15-minute validity window

`/dev/payment-handoff` is a Stripe Link mandate conversion prototype. It is experimental and US-only.

A chatbot returns text. Zolofy returns a verifiable commerce object.

## Architecture

```text
Buyer intent
-> variable extraction
-> merchant CPQ logic
-> ephemeral SKU / resolved offer
-> SHA-256 mandate hash
-> RS256 merchant signature
-> 15-minute validity window
-> payment handoff
```

## What is implemented

- Zolly variable extraction
- Merchant Lab CPQ configuration
- deterministic formula evaluation
- bounds validation
- AP2-style mandate generation
- RS256 signing
- JWKS/public key discovery
- UCP discovery profile
- API docs for mandate and CPQ
- testbench
- MCP beta docs and tool surface

## Live endpoints

- https://zolofy.co
- https://zolofy.co/testbench
- https://zolofy.co/.well-known/ucp
- https://zolofy.co/.well-known/ucp-keys
- https://zolofy.co/api/docs/mandate
- https://zolofy.co/api/docs/cpq
- https://zolofy.co/api/docs/mcp

## MCP / agent interface

Zolofy's MCP surface is in beta. Tool docs are live at `/api/docs/mcp`.

Tools:

- `list_products`
- `resolve_price`
- `create_checkout_mandate`
- `validate_mandate`

The hosted MCP endpoint is `/api/mcp`. Treat the overall MCP surface as beta.

Zolofy is agent-readable through MCP, UCP discovery, public key verification, and `/llms.txt`.

See [`docs/agent-integration.md`](docs/agent-integration.md) for the full external-agent integration guide, and run `npm run proof:agent` to drive the MCP endpoint end to end with no SDK.

## Security model

- The LLM never calculates price.
- The merchant formula is the source of truth.
- The private key never leaves the server.
- PEM normalization is fixed.
- Production fails closed and does not emit silent unsigned mandates.
- The public key is available through `/.well-known/ucp-keys`.
- Mandates expire after 900 seconds.

## What Zolofy is not

- not a payment processor
- not a marketplace yet
- not a Shopify wrapper
- not a generic chatbot
- not a wallet
- not replacing service agents or payment rails

## Ecosystem fit

Zolofy is designed to sit between service agents and agent wallets.

The interface aligns around buyer intent, merchant-resolved offers, signed checkout mandates, and payment handoff. It does not require agents to trust model-generated prices, and it does not replace the payment rail or wallet layer.

## Development

### Prerequisites

- Node.js 20+
- A [Convex](https://convex.dev) account
- An OpenAI API key
- An RSA-2048 key pair for mandate signing

### 1. Clone and install

```bash
git clone https://github.com/zolofy/zolofy-agentic.git
cd zolofy-agentic
npm install
```

### 2. Set up Convex

```bash
npx convex dev
```

This prompts you to log in and create a project, then writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` into `.env.local`.

### 3. Generate a merchant signing key

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 \
  | openssl pkcs8 -topk8 -nocrypt -outform PEM
```

Copy the full PEM output, including `-----BEGIN PRIVATE KEY-----` headers, into `.env.local` as `MERCHANT_PRIVATE_KEY`.

### 4. Configure environment variables

Copy `.env.example` to `.env.local` and fill in all values:

```bash
cp .env.example .env.local
```

### 5. Seed the catalog

```bash
curl http://localhost:3000/api/seed
```

### 6. Run the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## License

ISC
