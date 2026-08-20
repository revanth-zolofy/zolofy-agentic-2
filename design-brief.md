ZOLOFY UX DOCTRINE

North star:
Turn buyer intent into merchant-authorized, agent-ready offers.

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