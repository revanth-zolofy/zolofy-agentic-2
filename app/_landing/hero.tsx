import Link from 'next/link';

import ProductShot from './product-shot';
import {
  BUILD_HREF,
  BUILD_LABEL,
  EXPERIENCE_VIBE_HREF,
  EXPERIENCE_VIBE_LABEL,
} from './links';
import Reveal from './reveal';

/**
 * One headline, one sentence, two paths, one picture of the product.
 *
 * What used to be here as well: a category eyebrow restating the headline,
 * a scroll cue, and a caption asserting a principle the page goes on to
 * assert four more times. The headline and the screenshot say it.
 */
export default function Hero() {
  return (
    <section className="zl-section zl-section--flush relative overflow-hidden pt-14 sm:pt-20">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(820px 460px at 78% 38%, rgba(124, 92, 255, 0.07), transparent 70%)',
        }}
      />

      <div className="zl-wrap relative grid grid-cols-[minmax(0,1fr)] items-center gap-14 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
        <div>
          <Reveal>
            <h1 className="zl-h1">
              Commerce infrastructure
              <br />
              for the agentic era.
            </h1>
          </Reveal>

          <Reveal delay={80}>
            <p className="zl-lede mt-7">
              Merchants define pricing, options and constraints. Zolofy resolves buyer requests
              into offers their business can stand behind.
            </p>
          </Reveal>

          <Reveal delay={160}>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              {/* Two paths, not two labels for one. With no showcase merchant
                  configured there is nothing to experience, so the control is
                  dropped rather than retargeted behind a label that promises
                  something else, and Build takes the primary slot alone. */}
              {EXPERIENCE_VIBE_HREF !== null && (
                <Link href={EXPERIENCE_VIBE_HREF} className="zl-btn zl-btn--primary">
                  {EXPERIENCE_VIBE_LABEL} <span aria-hidden>&rarr;</span>
                </Link>
              )}
              <Link
                href={BUILD_HREF}
                className={`zl-btn ${EXPERIENCE_VIBE_HREF === null ? 'zl-btn--primary' : 'zl-btn--ghost'}`}
              >
                {BUILD_LABEL} <span aria-hidden>&rarr;</span>
              </Link>
            </div>
          </Reveal>
        </div>

        <Reveal delay={120} className="w-full lg:justify-self-end">
          <ProductShot
            name="vibe"
            alt="Vibe Shopping with a resolved offer: the merchant's own imagery, the buyer's configuration, an itemised total and the action to continue."
            priority
          />
        </Reveal>
      </div>
    </section>
  );
}
