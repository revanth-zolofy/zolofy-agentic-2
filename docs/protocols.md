# Protocols

How Zolofy relates to the agent and commerce protocols in circulation.

## Wording discipline

Claims about other people's protocols are easy to overstate and expensive to get
wrong. This document uses a fixed vocabulary, and means it literally:

| Term | Means |
|---|---|
| **implements** | Built, running, verifiable today |
| **aligned with** | Shares the model or vocabulary; no conformance claim |
| **designed to interoperate with** | Deliberately structured to work alongside it; not yet built |
| **maps to** | A documented correspondence exists between our concepts and theirs |
| **adapter planned** | On the roadmap, not started |

Terms **not** used anywhere in this repository, because none of them are true:
*certified*, *officially compliant*, *partnered*, *supported by*, *endorsed*.

If you find one, it is a bug — please open an issue.

---

## The position

**Zolofy tries to preserve a stable authority artifact while transports and protocols
evolve.**

Agent protocols are young and moving fast. MCP is widely adopted now; UCP, AP2 and A2A
address overlapping problems with different assumptions; more will arrive. Betting the
architecture on any one of them means re-issuing every previously signed artifact each
time the field shifts.

So Zolofy treats protocols as **edges**, not as the centre. A protocol determines how a
request arrives and how a result is handed back. It does not determine what an offer
*is*. The signed artifact — canonical body, digest, signature, validity window — is
defined independently of any of them, and is verifiable with nothing but the artifact
and a public key.

The practical test: **an artifact issued over MCP today should still verify unchanged
after MCP is replaced.** Everything in [`artifacts.md`](artifacts.md) is designed for
that property.

---

## MCP — Model Context Protocol

**Implements.** This is the live agent interface.

- JSON-RPC 2.0 at `POST https://www.zolofy.co/api/mcp`
- Protocol version `2025-03-26`; `serverInfo: zolofy-mcp 1.0.0`
- `initialize`, `tools/list`, `tools/call`
- Non-standard convenience: `GET /api/mcp/tools` returns the tool list over plain HTTP
  for clients that want discovery without a JSON-RPC handshake

Six tools; see [`../README.md`](../README.md) and [`agent-integration.md`](agent-integration.md).

**Known issue.** `https://zolofy.co/api/mcp` (apex) returns `307` to `www`. Many MCP
clients do not follow redirects on `POST`. Use `www.zolofy.co`.

**Limitation.** The endpoint is unauthenticated. Anyone can list the catalog, resolve a
price and mint a signed mandate.

## UCP — Universal Commerce Protocol

**Aligned with**, and partially implements discovery.

- Profile document served at `/.well-known/ucp` — `ucp_version: 2026-04-08`,
  `profile: dev.ucp`, capability `dev.ucp.shopping.checkout`
- Public keys served as JWKS at `/.well-known/ucp-keys`

Zolofy's mandate model was developed alongside UCP's checkout vocabulary and borrows
its shape. This is **not** a conformance claim: there is no certification process
Zolofy has passed, and no UCP body has reviewed this implementation.

The `validity_window` concept is an area of active interest — the repo previously
described co-authoring an Enhancement Proposal for it. That work is **not currently in
progress**; treat it as an intention, not a commitment.

## AP2 — Agent Payments Protocol

**Aligned with** on the mandate concept; **adapter planned** for anything executable.

Zolofy's `create_checkout_mandate` tool description refers to minting "a signed AP2
mandate", and the shape — a signed, time-bound authorisation distinct from the payment
itself — follows AP2's model. What Zolofy has **not** done is implement AP2's payment
rails, its credential handling, or any conformance surface. No funds move anywhere in
this system.

Treat the current mandate as *AP2-shaped*, not as AP2.

## A2A — Agent-to-Agent

**Designed to interoperate with.** No implementation.

The Commerce Trace is the closest thing: it signs a cart body that a *different*
provider's agent assembled, without Zolofy holding credentials for or executing against
that provider. That is agent-to-agent interoperation in the practical sense — one
agent's work made verifiable for another party — but it is not the A2A protocol, and no
A2A transport is implemented.

## Future commerce protocols

**Adapter planned**, deliberately unnamed.

The architecture's claim is that adding a protocol should mean adding an adapter at the
edge, not changing the authority layer. That claim is currently **untested** — MCP is
the only implemented transport, so the abstraction has never had to survive a second
one. The first additional adapter is what will prove or disprove it.

---

## Summary

| Protocol | Relationship | Built |
|---|---|---|
| MCP | implements | ✓ live, unauthenticated |
| UCP | aligned with; discovery implemented | ◐ profile + JWKS served |
| AP2 | aligned with (mandate shape) | ○ no rails, no conformance |
| A2A | designed to interoperate with | ○ none |
| Others | adapter planned | ○ none |

Status legend matches [`../CURRENT_STATE.md`](../CURRENT_STATE.md): ✓ built · ◐ partial
· ○ not built.
