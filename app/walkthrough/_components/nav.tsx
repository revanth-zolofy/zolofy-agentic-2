'use client';

/* ------------------------------------------------------------------ */
/*  Walkthrough navigation.                                             */
/*                                                                     */
/*  Not the homepage's nav: that bar is styled for a near-black ground  */
/*  and its "Explore demo" action points at this very page, which is a  */
/*  dead click once you are already standing on it. This bar instead    */
/*  gives a clear way back to the overview and keeps the step-jump      */
/*  list local to the walkthrough's own five stages.                   */
/* ------------------------------------------------------------------ */

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { GITHUB_HREF } from '../../_landing/links';

export default function WalkthroughNav() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className="sticky top-0 z-50 bg-white/85 backdrop-blur-md"
      style={{
        borderBottom: `1px solid ${scrolled ? 'var(--wt-border)' : 'transparent'}`,
        boxShadow: scrolled ? '0 1px 0 rgba(23,23,35,0.02), 0 8px 20px -16px rgba(23,23,35,0.18)' : 'none',
        transition: 'border-color 200ms var(--wt-ease), box-shadow 200ms var(--wt-ease)',
      }}
    >
      <div className="wt-wrap flex h-14 items-center justify-between gap-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="Zolofy home">
          <Image src="/Z_ICON.png" alt="" width={22} height={22} priority className="rounded-[5px]" />
          <span className="text-[14.5px] font-semibold tracking-[-0.025em] text-[color:var(--wt-text)]">
            Zolofy
          </span>
          <span className="wt-mono hidden rounded-full border border-[color:var(--wt-border-2)] bg-[color:var(--wt-bg-2)] px-2.5 py-[3px] text-[10.5px] text-[color:var(--wt-text-3)] sm:inline-block">
            walkthrough
          </span>
        </Link>

        <nav className="hidden items-center gap-7 md:flex" aria-label="Stages">
          {[
            ['#buyer-request', 'Request'],
            ['#resolved-offer', 'Offer'],
            ['#commercial-authority', 'Authority'],
            ['#execution', 'Execution'],
            ['#commerce-trace', 'Trace'],
          ].map(([href, label]) => (
            <a key={href} href={href} className="wt-link text-[13px] tracking-[-0.008em]">
              {label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <a
            href={GITHUB_HREF}
            target="_blank"
            rel="noopener noreferrer"
            className="wt-link hidden text-[13px] tracking-[-0.008em] sm:inline"
          >
            GitHub
          </a>
          <Link href="/" className="wt-btn wt-btn--ghost wt-btn--sm">
            <span aria-hidden>&larr;</span> Overview
          </Link>
        </div>
      </div>
    </header>
  );
}
