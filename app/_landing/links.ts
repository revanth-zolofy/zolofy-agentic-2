/** Outbound destinations used across the public site, declared once. */

/**
 * THE PUBLIC SITE OFFERS EXACTLY TWO PATHS, AND THEY ARE DIFFERENT PLACES.
 *
 *   A. EXPERIENCE Zolofy — open a real merchant's buyer surface and shop it.
 *   B. BUILD with Zolofy — open the merchant tooling and define commerce.
 *
 * They are modelled as two separate constants rather than one "primary CTA"
 * because they are not two labels for one destination. Collapsing them is
 * how the homepage previously ended up offering "Build your commerce" in
 * the nav, "Build your commerce" as the hero primary and "Build yours" as
 * the hero secondary: three controls, one destination, two near-identical
 * labels, and no way for a visitor to tell what the difference was.
 */

/**
 * The showcase merchant, if one has been nominated.
 *
 * There is deliberately NO hardcoded merchant here. A slug in this constant
 * is a public CTA pointed at one real business, and the only honest source
 * for which business that is, is configuration — not a value checked into
 * the repository beside the product that is supposed to be merchant-neutral.
 *
 * Whatever slug is configured is an ORDINARY merchant: no special code
 * path, no seeded data, no fallback content, no privileges. It renders
 * through `/vibe/[merchantSlug]` on exactly the same terms as a merchant
 * created five minutes ago, and it only resolves at all if that merchant
 * has BOTH published commerce AND enabled Vibe Shopping in their own
 * Business Profile. Point this at a different slug and the site follows.
 *
 * Read at build time via NEXT_PUBLIC_, because these are static links on
 * statically rendered marketing pages.
 */
export const SHOWCASE_MERCHANT_SLUG: string | null =
  (process.env.NEXT_PUBLIC_SHOWCASE_MERCHANT_SLUG ?? '').trim() || null;

/* ── path A: experience ─────────────────────────────────────────────── */

/**
 * A real merchant's Vibe Shopping surface, or `null` when none is
 * configured.
 *
 * NULL IS A MEANINGFUL STATE, not a defect to paper over. With no showcase
 * merchant nominated there is genuinely nothing to experience, and the
 * honest response is to not offer the path — never to invent a demo
 * merchant, and never to quietly retarget the button at `/create` while
 * keeping a label that promises something else. Callers must handle null
 * by omitting the control, which is why this is typed nullable rather than
 * given a fallback here.
 */
export const EXPERIENCE_VIBE_HREF: string | null =
  SHOWCASE_MERCHANT_SLUG === null ? null : `/vibe/${SHOWCASE_MERCHANT_SLUG}`;

export const EXPERIENCE_VIBE_LABEL = 'Experience Vibe Shopping';

/* ── path B: build ──────────────────────────────────────────────────── */

/** Merchant onboarding. Always available — it needs no merchant to exist. */
export const BUILD_HREF = '/create';

export const BUILD_LABEL = 'Build your commerce';

/* ── everything else ────────────────────────────────────────────────── */

/** Final conversion step, reached after experiencing and building. */
export const PILOT_HREF = '/pilot';

/**
 * `/walkthrough` is deliberately NOT linked from the public journey any
 * more. It still exists and still works, but the real product is now the
 * walkthrough: the technical proof should be reached contextually from a
 * real transaction (/q/[sessionId]), not offered as the first thing a
 * visitor does. Nothing in the funnel may depend on it.
 */

export const GITHUB_HREF = 'https://github.com/revanth-zolofy/zolofy-agentic-2';
