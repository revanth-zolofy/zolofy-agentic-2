import Link from 'next/link';

import {
  BUILD_HREF,
  BUILD_LABEL,
  EXPERIENCE_VIBE_HREF,
  EXPERIENCE_VIBE_LABEL,
  GITHUB_HREF,
} from '../links';
import Reveal from '../reveal';

export default function FinalCta() {
  return (
    <section id="start" className="zl-section relative overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(880px 420px at 20% 100%, rgba(124, 92, 255, 0.08), transparent 72%)',
        }}
      />

      <div className="zl-wrap relative">
        <Reveal>
          <h2 className="zl-h1 max-w-[14ch]">Build your commerce.</h2>
        </Reveal>

        <Reveal delay={80}>
          <p className="zl-lede mt-8 max-w-[52ch]">
            Open source. Read the reference implementation or run it yourself.
          </p>
        </Reveal>

        <Reveal delay={180}>
          <div className="mt-10 flex flex-wrap items-center gap-3">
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
            <a
              href={GITHUB_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="zl-btn zl-btn--ghost"
            >
              GitHub <span aria-hidden>&#8599;</span>
            </a>
          </div>
        </Reveal>

        <Reveal delay={240}>
          <ul className="mt-14 flex flex-wrap gap-x-6 gap-y-2 border-t border-[color:var(--z-line)] p-0 pt-6 text-[12px] text-[color:var(--z-text-4)]">
            <li>Technical preview.</li>
            <li>Synthetic demo data.</li>
            <li>Mock execution.</li>
            <li>No real payments.</li>
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
