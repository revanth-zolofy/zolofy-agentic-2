# Core architecture

Use this note for changes to contracts, resolution, quotes, sessions, mandates,
execution, protocol adapters or merchant authoring.

## Authority boundary

OpenCommerce Core turns merchant-authorized commercial definitions into deterministic
artifacts. AI may interpret buyer intent and propose candidate values; it never decides
commercial truth. Price, availability, eligibility, policy, supported configuration
and authorization must come from merchant-owned data and deterministic code.

Protocols are transport adapters. MCP is the implemented agent interface today; UCP,
AP2, A2A and future transports must not redefine the authority artifact or introduce a
second commercial truth path.

## Determinism and trust

- Core remains pure and dependency-free: inject clocks, IDs, storage, networks and
  provider behavior at the application boundary.
- Hash exactly the canonical commercial projection. A value that can affect commerce
  must also be inside publication review.
- Machine-extracted values are proposals and block publication until confirmed or
  edited by merchant authority.
- Use integer minor units at persistence and API boundaries and `BigInt` for Core
  arithmetic. Reject overflow and invalid inputs; do not coerce them.
- Issued or accepted commercial artifacts are immutable. Mutations require explicit
  lifecycle transitions, idempotency and an auditable replacement/supersession model.
- Verification fails closed on malformed, expired, tampered, replay-conflicting or
  unverifiable artifacts.
- Presentation data—names, images, branding and display copy—stays outside the contract
  and cannot move a contract hash.

## Vertical boundary

`primary_vertical` and similar classification are authoring-time metadata used to
shape forms, suggestions or reusable templates. Runtime resolution, sessions,
mandates, policy and execution must remain vertical-neutral and must not branch on
that metadata. Provider and assertion types remain opaque identifiers, not closed
vertical enums.

## Current implementation caveat

The live MCP tools still call the older Convex CPQ engine. OpenCommerce Core contains
the content-addressed contract and publication authority gate, but MCP does not yet
reach it. Never describe the agent-facing path as Core-backed until the code and
`CURRENT_STATE.md` say so.
