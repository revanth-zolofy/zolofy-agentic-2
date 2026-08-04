# OpenCommerce Core

**Status: v0 — UNSTABLE.** `opencommerce.contract/v0` may change in any way before v1. Pin the schema id and reject mismatches.

The deterministic foundation for OpenCommerce quoting.

> **AI proposes or interprets. Merchant authority authorizes. Deterministic code calculates.**
>
> An extractor may suggest that a room costs 95.00. It may not make that a price a buyer can act on. Only a merchant can grant commercial authority, and only deterministic code may compute what follows from it.

Zero runtime dependencies. No I/O, no clock, no framework, no provider, no datastore.

---

## What is here

```
Commerce Contract → resolve() → Commercial Result → createQuote() → Quote → Event Log
```

| Area | Module |
|---|---|
| Contract v0 types | `src/contract/types.ts` |
| Validation + security limits | `src/contract/validate.ts`, `src/contract/limits.ts` |
| Trust / review state | `src/contract/trust.ts` |
| Publication gate | `src/contract/publication.ts` |
| Canonical JSON + commercial projection | `src/canonical/` |
| Contract hashing | `src/hash/` |
| Money, rationals, rounding | `src/money/` |
| Pure resolver | `src/resolver/` |
| Quote, factory, lifecycle, edits | `src/quote/` |
| Append-only events | `src/events/` |
| Ports (interfaces only) | `src/ports/` |

Not here, by design: persistence implementations, HTTP, payments, signing, supersession, revalidation, application wiring.

---

## Contract identity and hashing

A contract's identity is its **commercial content**, expressed as:

```
sha256:<64 lowercase hex characters>
```

The preimage includes exactly: `merchant_id`, `schema_version`, `offerings`, `inputs`, `pricing`, `rules`, `policies`, `tax_treatment`, `quote_ttl`.

It excludes: `contract_id`, `version`, `status`, `created_at`, `updated_at`, `contract_hash`, `metadata`, `trust`.

`trust` is excluded deliberately. Confirming an extracted price changes *who vouches for it*, not the commerce it describes — a merchant review must not move the contract's commercial identity.

Canonicalization before hashing: NFC-normalize keys and string values, sort keys by UTF-16 code unit (JCS ordering), UTF-8 encode, no insignificant whitespace, arrays keep their order, and numbers are restricted to safe integers. The integer-only rule removes float formatting ambiguity entirely rather than reasoning about it.

**Loading a stored or imported contract**: validate structure → recompute the hash → reject on mismatch. `loadContract()` does all three; a contract that disagrees with its own hash is refused.

---

## Money

- Integer **minor units** at every persistence and API boundary, with an explicit currency.
- **BigInt** for all intermediate arithmetic. No float ever touches a commercial value.
- `MAX_AMOUNT_MINOR = 1_000_000_000_000`, enforced on construction and on every result.
- Multipliers are **integer rationals** `{ n, d }`; percentages are **integer basis points**. `rational(1.5, 2)` throws.
- Rounding is **`HALF_UP_AWAY_FROM_ZERO`**: `2.5 → 3`, `-2.5 → -3`.
- **Multiply first, divide last, round once per line item.** `computeLineItemAmount()` folds every quantity and factor into one numerator/denominator pair and rounds a single time, so `100 × 1/3 × 3` is exactly `100`.

Supported currencies are deliberately few — **INR, USD, EUR, AED** — each with an explicit ISO-4217 exponent. Add a currency only when a real requirement needs it; an unknown code is a validation failure, never a silent pass.

---

## Rules: what a contract may express

Contracts are **data, not programs**. There is no expression language and there never will be one in this shape.

Forbidden by construction: `eval`, the `Function` constructor, SQL, arbitrary JavaScript, and **arbitrary regular expressions**. Contract v0 carries no `pattern` field of any kind — a merchant-supplied regex is both a ReDoS vector and an unbounded semantic surface. If parsing hints are needed later they will be closed declarative structures (aliases, enumerations, named matcher types), never a matcher language.

The permitted vocabulary is small and closed:

- **pricing** — a base money field, integer quantity inputs, an exact rational factor, and boolean-conditional rational factors.
- **rules** — `filter_offerings` / `require_offering` / `enable_when`, with comparators `lte`, `gte`, `eq`, `includes`, compared against a literal or a declared input.
- Evaluation order is **explicit array order**.

---

## Trust and the publication gate

Every commercial value carries a review state:

| State | Authority |
|---|---|
| `extracted` | Proposed by a machine. **Blocks publication.** |
| `rejected` | Refused by the merchant. **Blocks publication.** |
| `confirmed` | Merchant stood behind it. Authorizes. |
| `edited` | Merchant changed it. Authorizes. |

The gate is **structural, not advisory**. `evaluatePublication()` enumerates commercially influential leaves using the *same* projection that builds the hash preimage, then resolves each against `trust` (most specific annotation wins; ancestors propagate). It returns every blocking path with a reason. It is impossible for a value to influence commerce yet escape the gate, and no field-name blacklist is involved.

Values with no annotation default to `confirmed` — they were authored by the merchant directly. **Importers must annotate everything they propose**; validation rejects annotations that point at nothing commercial, so the two sets cannot drift apart.

---

## Tenant isolation

`merchant_id` is required on every contract, and every repository interface is merchant-scoped by construction:

```ts
getContract(merchantId, contractId)              // the only shape that exists
getQuote(merchantId, quoteId)
appendEvent(merchantId, event, idempotencyKey)
```

`getQuote(quoteId)` cannot be written. `assertMerchantScope()` guards any path that resolves a contract by id.

---

## Provider direction

```
providers ──depends on──▶ core
core ──never depends on──▶ providers
```

Core declares **interfaces** (`Hasher`, `Clock`, `ContractRepository`). Implementations live outside. The one shipped implementation, `webCryptoHasher`, uses the standard `globalThis.crypto.subtle` — no `node:crypto` import, no crypto dependency. Runtimes without Web Crypto inject their own `Hasher`.

---

## The resolver

```ts
resolve(contract, inputs) → ResolutionResult
```

Pure: no clock, no ids, no storage, no network, no environment, no providers, no mutation of the contract. The same `contract_hash` and inputs always produce the same result.

The outcome is a discriminated union:

| Status | Payload |
|---|---|
| `missing_inputs` | the `InputDefinition[]` still required |
| `unresolvable` | `UnresolvableReason[]` — `{ code, path, detail, offering_type?, pricing_rule_id? }` |
| `resolved` | `CommercialResult` |

A `CommercialResult` carries `contract_id`, `contract_version`, `contract_hash`, `merchant_id`, normalized `inputs`, `line_items`, `total`, `currency` and `ttl_seconds` — and no timestamps at all.

**`total` is never computed independently.** Each line rounds once inside `computeLineItemAmount()`, then the total is `sumMoney()` over those final amounts, so `sum(line_items) === total` holds by construction.

Inputs are validated, not coerced: `"3"` is not `3`. Defaults declared on the contract are applied; declared `min`/`max`/`options` are enforced.

Rule evaluation walks `contract.rules` in **explicit array order**, and each line item records the `applied_rules` it passed through, so ordering is observable in the output rather than merely asserted. When several offerings survive, the *contract* decides via `pricing[].selection` — `sole_match` (default) refuses ambiguity outright; `lowest_amount` takes the cheapest with a deterministic tie-break on offering id. The resolver never invents a preference.

A candidate that cannot be priced (missing base money, overflow) fails the resolution rather than being silently dropped — quietly quoting a different offering would hide a merchant data fault.

## Quote

```ts
createQuote(result, { quoteId, now, status? }) → Quote
```

Time and identity enter here, once, explicitly: `now` is injected milliseconds, `quoteId` is injected. Core generates neither. `created_at` and `expires_at` are derived from `now` and `ttl_seconds`.

A quote keeps `contract_hash`, so the exact commercial content that produced it is auditable forever.

**Default status is `needs_merchant_review`.** Resolution succeeding is not authority.

Persisted statuses: `draft`, `needs_merchant_review`, `issued`, `accepted`, `rejected`. **`expired` is never persisted.**

| Status | Mutability |
|---|---|
| `draft`, `needs_merchant_review` | editable |
| `issued`, `accepted`, `rejected` | immutable |

`assertEditable()` is the structural guard every mutation path calls first, and quotes are frozen objects, so an issued quote cannot be edited by accident. No supersession in this release.

### Expiry is derived, never scheduled

```ts
effectiveQuoteStatus(quote, now) → QuoteStatus | 'expired'
```

Applies only to `draft`, `needs_merchant_review` and `issued`, and only when `now >= expires_at`. `accepted` and `rejected` never become expired merely because time passed. The persisted status is never rewritten.

### Edits produce diffs, and the total is derived

```ts
applyQuoteEdits(quote, edits) → { quote, diff }
```

Each change is `{ path, before, after, reason? }` at deterministic paths such as `/line_items/0/amount/amount_minor` — never a bare `edited: true`. There is no edit operation that sets the total: it is always recomputed from the final line items, so `sum(line_items) === total` survives every edit.

## Event log

Append-only, tenant-scoped, idempotent. Event types: `intent_received`, `inputs_updated`, `resolution_started`, `resolution_failed`, `quote_created`, `merchant_review_requested`, `quote_edited`, `quote_approved`, `quote_rejected`.

```ts
createEvent({ eventId, merchantId, quoteId?, type, payload?, now, idempotencyKey })
appendEvent(merchantId, event, idempotencyKey)
```

`idempotencyKey` is a required parameter, not an optional field — a mutating append without one cannot be expressed. Re-appending a key already seen for that merchant returns the stored event with `appended: false`. Payloads pass the same hostile-shape checks as contracts. No persistence implementation ships; an in-memory repository lives in `test/helpers/` purely to prove the semantics.

## No clock inside deterministic core

Nothing in the resolver reads the time. The `Clock` port is declared for the edge; a boundary test fails the build on `Date.now()`, `new Date()` or `Math.random()` anywhere in `src/`. Constructing a `Date` from an *injected* value is how the quote factory formats timestamps.

---

## Security posture

Validation runs a structural scan before interpreting any field, rejecting: prototype-pollution keys (`__proto__`, `prototype`, `constructor`), excessive nesting, oversized arrays/strings/keys, total node count, non-integer and non-finite numbers, and unsafe integers. Semantic validation then enforces duplicate-id detection, reference integrity, supported currencies, integer rationals, flat string `metadata`, schema-version match, and hash format. Every issue is reported with a code and a path.

---

## Development

Requires **Node 22.18+** (native TypeScript type stripping) or **Node 20+** with a TypeScript loader. No dependencies to install.

```bash
node --test "test/**/*.test.ts"     # tests
npx tsc --noEmit -p tsconfig.json   # core typecheck (no Node types)
```

The application does **not** import this package yet. Wiring is a later PR.
