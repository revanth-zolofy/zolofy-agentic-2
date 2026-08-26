# Claude Desktop demo — Swiggy MCP × Zolofy MCP

This demo shows Claude Desktop using two MCP servers together:

- A **Swiggy Instamart MCP** that prepares a cart from natural-language intent.
- The **Zolofy MCP**, which signs the resulting cart into a verifiable
  commerce trace before any checkout step.

The goal is to demonstrate the **execution-vs-verification split**:

> Provider MCPs (Swiggy, etc.) execute commerce.
> Zolofy MCP signs the boundary the user is about to approve.

Zolofy does not process payment, does not store provider credentials, does not
call checkout, and does not claim a Swiggy partnership.

## Claude Desktop setup

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS
(or the Windows equivalent) and register both MCPs:

```json
{
  "mcpServers": {
    "swiggy-instamart": {
      "command": "npx",
      "args": ["-y", "<your-swiggy-mcp-package>"],
      "env": {
        "SWIGGY_API_KEY": "<your-key>"
      }
    },
    "zolofy": {
      "url": "https://www.zolofy.co/api/mcp",
      "transport": "http"
    }
  }
}
```

> Replace `<your-swiggy-mcp-package>` with whatever Swiggy MCP you actually use.
> Zolofy does not ship one and does not endorse any particular implementation.

Restart Claude Desktop. Confirm in the Tools panel that the four Zolofy tools
plus the Swiggy MCP's tools are listed.

## Swiggy MCP setup (placeholder)

This demo is provider-agnostic. The Swiggy MCP must, at minimum, expose tools
that let the agent:

1. Search Instamart for items matching natural-language queries.
2. Inspect item details (price, availability, unit size).
3. Build a cart from a list of SKUs and quantities.
4. Optionally execute checkout — **the agent must not call this without
   explicit user approval.**

Zolofy never interacts with the Swiggy MCP. It only consumes the cart object
the agent assembles.

## Zolofy MCP setup

The Zolofy MCP is hosted — no install required. Use the endpoint
`https://www.zolofy.co/api/mcp` for production, or `http://localhost:3000/api/mcp`
when running this repo locally.

Local prerequisites for full RS256 signatures:

- `MERCHANT_PRIVATE_KEY` set in `.env.local` (PKCS#8 PEM).
- `NEXT_PUBLIC_CONVEX_URL` set (for the other four tools — not needed by
  `create_commerce_trace`).

Without `MERCHANT_PRIVATE_KEY`, the development server returns the literal
string `demo-unsigned-mandate` in place of a JWT, so you can see the flow
without configuring keys.

## Demo prompt

Open a new chat in Claude Desktop and paste:

> I want to order 2L milk, brown bread, and bananas from Swiggy Instamart for
> tomorrow morning delivery. Keep the total under ₹500 and stick to vegetarian
> items.
>
> Use the Swiggy Instamart MCP to find items and build a cart, but do NOT
> place the order. Once the cart is ready, call the Zolofy MCP
> `create_commerce_trace` tool to sign the cart into a verifiable trace.
> Show me the trace and the trace_sha256, and explicitly ask me to approve
> before any checkout step.

## Expected flow

1. **Intent capture.** Claude reads the prompt and notes the constraints
   (delivery window, max total, dietary).
2. **Swiggy MCP search.** Claude calls the Swiggy MCP's `search_items` (or
   equivalent) once per requested item.
3. **Cart build.** Claude calls the Swiggy MCP's `build_cart` tool with the
   chosen SKUs.
4. **Zolofy trace.** Claude calls `zolofy.create_commerce_trace` with:
   - `provider: "swiggy-instamart"`
   - `vertical: "grocery"`
   - `user_intent`: the user's verbatim prompt
   - `constraints`: the parsed constraints object
   - `selected_items`: the cart items from the Swiggy MCP
   - `cart_total`: the cart total in major units
   - `currency: "INR"`
   - `tool_plan`: the ordered list of upstream tool calls
   - `requires_user_confirmation: true`
5. **Zolofy returns** a trace object that includes `trace_id`, `trace_sha256`,
   `merchant_authorization` (RS256 JWT), `expires_at` (15 min in the future),
   and `status: "ready_for_user_confirmation"`.
6. **User approval.** Claude shows the user the trace and waits for explicit
   approval. **Claude must not call the Swiggy checkout tool until the user
   confirms.**
7. **Checkout (out of scope).** If the user approves, Claude can hand off to
   the Swiggy MCP's checkout tool. Zolofy is not involved in this step.

## Inspecting the trace

The agent (or the user) can verify the signature manually:

1. Fetch the JWKS at `https://www.zolofy.co/.well-known/ucp-keys`.
2. Verify the `merchant_authorization` JWT against the public key with any
   JOSE library.
3. Check that the JWT's `mandate_sha256` matches the SHA-256 of the trace
   body **without** the `trace_sha256`, `merchant_authorization`, and `status`
   fields (the body that was hashed before signing).
4. Confirm `exp` is in the future and matches `expires_at`.

If any check fails, treat the trace as invalid and stop.

## Local dev page

Visit `/dev/swiggy-zolofy` while `npm run dev` is running to see a
self-contained walk-through that:

- Renders an illustrative user intent and constraints.
- Shows a sample Swiggy tool plan and cart.
- Calls the local `/api/mcp` `create_commerce_trace` endpoint.
- Renders the signed trace and an explicit approval gate.

## Safety notes

- **Do not process payment.** This demo never calls the Swiggy checkout tool.
  Approval is the boundary.
- **Do not store Swiggy credentials.** Zolofy receives a cart object, never a
  Swiggy session token, API key, or user credential. Keep the Swiggy MCP's
  env separate.
- **Do not claim partnership.** Zolofy is not affiliated with Swiggy. The
  provider string is metadata supplied by the agent.
- **Do not invent prices.** Zolofy signs the cart total the Swiggy MCP
  provides. It does not recompute or validate prices.
- **Do not call checkout by default.** `requires_user_confirmation` must be
  `true` until the user has explicitly approved the trace in the current
  conversation.

## What this demo proves

A Claude Desktop agent can chain a provider MCP (which executes the commerce
work) with the Zolofy MCP (which produces a signed, time-bound, verifiable
approval boundary) — without merging the two surfaces and without giving the
verification layer access to the provider's credentials or checkout
endpoints.
