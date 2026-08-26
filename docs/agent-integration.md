# Zolofy agent integration

This document explains how an external agent can call Zolofy to turn buyer intent
into a verified, signed checkout mandate.

The interface is MCP over JSON-RPC 2.0, hosted at `/api/mcp`. There is no SDK and
no npm package — point any MCP-compatible client at the endpoint, or speak
JSON-RPC directly with `fetch`.

## Endpoint

> **Use `www.zolofy.co`.** The apex `zolofy.co` answers `307 Temporary Redirect`, and
> many MCP clients do not follow a redirect on `POST` — a client pointed at the apex
> will appear to hang or fail to initialize.

- Base URL (production): `https://www.zolofy.co`
- MCP endpoint: `POST https://www.zolofy.co/api/mcp`
- Discovery: `GET https://www.zolofy.co/api/mcp/tools`
- UCP profile: `GET https://www.zolofy.co/.well-known/ucp`
- JWKS: `GET https://www.zolofy.co/.well-known/ucp-keys`

All requests are JSON. CORS is enabled for `*`.

## Initialize

```http
POST /api/mcp
Content-Type: application/json
```

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-03-26",
    "clientInfo": { "name": "my-agent", "version": "0.1.0" }
  }
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2025-03-26",
    "capabilities": { "tools": { "listChanged": false } },
    "serverInfo": { "name": "zolofy-mcp", "version": "1.0.0" }
  }
}
```

## tools/list

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/list"
}
```

Response includes the four tools described below, each with a JSON Schema
`inputSchema`.

## tools/call

All tool calls follow the same envelope:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "<tool_name>",
    "arguments": { /* per-tool */ }
  }
}
```

The result envelope is:

```json
{
  "content": [{ "type": "text", "text": "<JSON-encoded result>" }],
  "structuredContent": { /* same result, parsed */ },
  "isError": false
}
```

Use `structuredContent` when available; fall back to parsing `content[0].text`.

### Tool: list_products

Arguments:

```json
{ "location": "Mauritius", "category": "rental" }
```

Both fields are optional. They are matched as case-insensitive substrings against
`storeLocation`, `productCategory`, and `subCategory`.

Result shape (array):

```json
[
  {
    "id": "<merchantProducts._id>",
    "productName": "string",
    "storeName": "string",
    "storeLocation": "string",
    "productCategory": "string",
    "subCategory": "string | null",
    "unit": "string",
    "baseRate": 0,
    "currency": "USD",
    "formula": "expr-eval expression",
    "variables": [
      {
        "name": "rental_days",
        "label": "Rental days",
        "role": "time | quantity | dimension",
        "min": 1,
        "max": 30,
        "hint": "How many days?"
      }
    ],
    "imageUrl": "string"
  }
]
```

### Tool: resolve_price

Arguments:

```json
{
  "productId": "<merchantProducts._id>",
  "variables": { "rental_days": 3 }
}
```

Variable keys must match `product.variables[].name`. Values must be finite numbers
inside `[min, max]`.

Result:

```json
{
  "price": 425,
  "currency": "USD",
  "formula_used": "baseRate * rental_days * (1 + chauffeur_uplift * is_chauffered)"
}
```

### Tool: create_checkout_mandate

Arguments are identical to `resolve_price`:

```json
{
  "productId": "<merchantProducts._id>",
  "variables": { "rental_days": 3 }
}
```

Result is an AP2-style mandate plus a JWT:

```json
{
  "ap2_version": "2026-04-08",
  "mandate_type": "cart",
  "mandate_id": "cart_eph_<skuId>",
  "merchant": { "name": "string", "location": "string" },
  "line_items": [
    {
      "name": "string",
      "unit": "string",
      "quantity": 1,
      "pricing_model": "cpq_formula",
      "catalog_base_rate_minor": 0,
      "cpq_line_total_minor": 0,
      "storeName": "string"
    }
  ],
  "total": {
    "currency": "USD",
    "cpq_total_minor": 0,
    "signed_cpq_total_minor": 0
  },
  "validity_window": {
    "ttl_seconds": 900,
    "expires_at": "ISO-8601"
  },
  "merchant_authorization": "<RS256 JWT>"
}
```

The TTL is 15 minutes (`900` seconds). After that the mandate must not be
presented to a wallet.

### Tool: validate_mandate

Arguments:

```json
{ "mandate_id": "cart_eph_<skuId>" }
```

Result:

```json
{
  "valid": true,
  "expires_at": "ISO-8601",
  "amount": 425,
  "currency": "USD"
}
```

`valid` is `true` only when the mandate exists, has `status = "active"`, and has
not yet passed its `expires_at`.

## Verifying mandate signatures

`merchant_authorization` is an RS256 JWT signed by the merchant signing key.

1. `GET /.well-known/ucp-keys` — returns a JWKS document with one key:

   ```json
   {
     "keys": [
       { "kty": "RSA", "n": "...", "e": "AQAB", "use": "sig", "alg": "RS256" }
     ]
   }
   ```

2. Verify the JWT against that key using any JOSE-compatible library
   (Node `jose`, Python `python-jose`, Go `go-jose`, etc.).

3. Check the JWT claims against the mandate body:
   - `mandate_id` matches `mandate.mandate_id`.
   - `mandate_sha256` matches `SHA256(JSON.stringify(mandate_body_without_authorization))`.
   - `amount_minor` matches `mandate.total.cpq_total_minor`.
   - `currency` matches `mandate.total.currency`.
   - `exp` is in the future and inside the `validity_window`.

If any check fails, treat the mandate as invalid and do not hand it off for
payment.

## Payment handoff

Zolofy stops at the signed mandate. It does not process payment, hold funds, or
store card credentials.

The recommended flow:

1. The agent calls `create_checkout_mandate` and receives the mandate +
   `merchant_authorization`.
2. The agent verifies the JWT against the JWKS at `/.well-known/ucp-keys`.
3. The agent presents the mandate to the buyer's agent wallet (AP2-compatible)
   along with `merchant_authorization`.
4. The wallet performs payment using its own rails and credentials.
5. The wallet returns its own signed payment proof to the merchant or the agent.

Zolofy's role ends at step 1. Steps 2–5 are the responsibility of the agent and
the wallet.

## Safety boundary

- Zolofy does not process payment.
- Zolofy does not hold or move funds.
- Zolofy does not store card or wallet credentials.
- Zolofy does not authorize charges; `merchant_authorization` only authorizes the
  *price* of the offer for the duration of the validity window.
- The merchant's private key never leaves the server. Only the public key is
  exposed, via `/.well-known/ucp-keys`.

If you need a payment integration, use an AP2-compatible wallet downstream of
Zolofy. Do not attempt to charge the buyer from inside the LLM agent.
