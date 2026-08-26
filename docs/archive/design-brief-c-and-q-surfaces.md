> **ARCHIVED — not current.** This document is kept for history and is not maintained.
> Links inside it may point at files that have since moved. For the current system see
> [`CURRENT_STATE.md`](../../CURRENT_STATE.md) and [`README.md`](../../README.md).
> Index: [`docs/archive/`](README.md).

> **Legacy.** Written around `/c/[slug]` and `/q/[id]` as the primary buyer-facing surfaces, before
> Vibe Shopping existed as a concept. `/c` is now legacy/frozen. Current design direction —
> including Vibe Shopping's conversation-left/Commerce-Canvas-right layout and the electric-purple
> accent — is in [`CLAUDE.md`](CLAUDE.md), which is authoritative. The principles below (merchant
> authority visible, no generic chatbot aesthetic, one obvious action per state) still hold; the
> route-specific guidance does not.

ZOLOFY UX DOCTRINE

For high-polish UI/interaction work, read and apply:
`.claude/skills/apple-design/SKILL.md`

Use it for motion, interaction physics, spacing, typography, hierarchy and fit-and-finish.
Do not blindly imitate Apple visual styling; apply the principles within Zolofy's own design language.

Design principles:
- merchant-first, not Zolofy-first
- quiet, premium, functional UI
- one obvious action per state
- hide protocol/infrastructure terminology from normal users
- show merchant authority wherever price/terms matter
- explain resolution without exposing implementation internals
- natural language in, structured trusted offer out
- no generic chatbot aesthetic
- no dashboard clutter
- no gratuitous gradients/cards/pills
- mobile quality must equal desktop



/c/[slug]:
merchant-branded intent and requirement capture.

/q/[id]:
resolved offer, commercial explanation, trust and confirmation.

The visual story should always be:
request → resolved facts → merchant rules → exact offer.

Use shadcn/ui + Tailwind.
Generate with design-taste-frontend.
Audit with web-design-guidelines.
Render and inspect with Playwright at desktop + mobile widths.
Iterate until visually clean before reporting completion.