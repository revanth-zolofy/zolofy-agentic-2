# Archive

Superseded documentation, kept because it is historically useful and removed from the
active tree because it is no longer true.

**Nothing in this directory describes the current system.** For that, start at
[`../../CURRENT_STATE.md`](../../CURRENT_STATE.md).

Files here are frozen. They are not updated, not corrected, and not linked from
current documentation except through this index.

| File | What it was | Superseded by |
|---|---|---|
| [`readme-convex-checkout-era.md`](readme-convex-checkout-era.md) | The README describing the Convex/Zolly checkout product, before OpenCommerce, Merchant Lab and Vibe Shopping existed | [`../../README.md`](../../README.md) |
| [`idea-strategic-framing.md`](idea-strategic-framing.md) | Early strategic framing — "Stainless for agentic commerce", universal multi-agent-platform infrastructure as the headline thesis | The distribution model in [`../../README.md`](../../README.md): power the shopping experience rather than own the shopper |
| [`design-brief-c-and-q-surfaces.md`](design-brief-c-and-q-surfaces.md) | UX doctrine written around `/c/[slug]` and `/q/[id]` as the primary buyer surfaces, before Vibe Shopping existed | Vibe Shopping; `/c` is frozen and `/q` is now the session/authorisation surface |
| [`deep-research-report.md`](deep-research-report.md) | Long-form market and protocol research | Nothing — retained as background reading, not as documentation |

## Why these were not deleted

Some of their mechanical detail is still accurate for the systems they describe — the
Convex CPQ formula behaviour, the RS256 mandate flow, environment variables. When
tracing why something is shaped the way it is, that history is worth having.

What made them a problem was sitting in the repository root, where a first-time reader
could not tell them apart from current documentation. Moving them fixed the problem
that mattered.
