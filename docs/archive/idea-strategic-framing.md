> **ARCHIVED — not current.** This document is kept for history and is not maintained.
> Links inside it may point at files that have since moved. For the current system see
> [`CURRENT_STATE.md`](../../CURRENT_STATE.md) and [`README.md`](../../README.md).
> Index: [`docs/archive/`](README.md).

> **Superseded strategic framing.** This is an earlier north star. The current locked product
> model — including the narrower distribution strategy ("don't own the shopper, power the shopping
> experience") — is in [`CLAUDE.md`](CLAUDE.md), which is authoritative. Kept for historical
> reference.

Zolofy is universal infrastructure for agentic commerce.

North star:
Define commerce once. Execute through any agent.

Zolofy should become for agentic commerce what Stainless became for SDKs.

Stainless helps companies turn one API surface into high-quality SDKs across developer ecosystems.

Zolofy helps merchants turn one commerce surface into safe, agent-executable workflows across AI ecosystems: OpenAI, Anthropic, Google Gemini, xAI, and future agent platforms.

The central object is the Merchant Commerce Contract.

The merchant defines:
catalog, services, pricing rules, availability, permissions, confirmation rules, execution actions, mandate policy, and trace requirements.

Zolofy exposes:
agent-readable tools, commerce sessions, resolved offers/carts, signed mandates, lifecycle state, execution adapters, and commerce traces.

Core product spine:
merchant commerce contract → agent discovery → commerce session → offer/cart resolution → user confirmation → signed mandate → lifecycle → execution → trace.

Trust boundary:
AI agent = untrusted actor.
Zolofy OS = trusted runtime.
Execution adapters = downstream plugins.

Zolofy is not tied to one model, one agent framework, one payment processor, or one marketplace.

Zolofy makes merchant commerce executable across the agentic internet.
