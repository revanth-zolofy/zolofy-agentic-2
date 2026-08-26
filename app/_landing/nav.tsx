'use client';

/* ------------------------------------------------------------------ */
/*  Site navigation.                                                   */
/*                                                                     */
/*  Deliberately small. Three in-page anchors, the repository, and the */
/*  demo. The hairline under the bar only appears once the page has    */
/*  scrolled, so the hero opens against an unbroken field.             */
/* ------------------------------------------------------------------ */

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { BUILD_HREF, BUILD_LABEL, GITHUB_HREF } from './links';

export type NavSection = { readonly href: string; readonly label: string };

const HOME_SECTIONS: readonly NavSection[] = [
  { href: '#product', label: 'Product' },
  { href: '#architecture', label: 'Architecture' },
];

/**
 * `sections` lets a page that is not the homepage carry its own middle
 * links — the walkthrough anchors back to the homepage rather than to
 * in-page ids that do not exist there.
 */
export default function SiteNav({ sections = HOME_SECTIONS }: { readonly sections?: readonly NavSection[] }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className="sticky top-0 z-50"
      style={{
        background: scrolled ? 'rgba(255, 255, 255, 0.72)' : 'transparent',
        backdropFilter: scrolled ? 'saturate(160%) blur(14px)' : 'none',
        WebkitBackdropFilter: scrolled ? 'saturate(160%) blur(14px)' : 'none',
        borderBottom: `1px solid ${scrolled ? 'var(--z-line)' : 'transparent'}`,
        transition: 'background-color 200ms var(--z-ease), border-color 200ms var(--z-ease)',
      }}
    >
      <div className="zl-wrap flex h-14 items-center justify-between gap-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="Zolofy home">
          <Image src="/Z_ICON.png" alt="" width={22} height={22} priority className="rounded-[5px]" />
          <span className="text-[14.5px] font-semibold tracking-[-0.028em]">Zolofy</span>
        </Link>

        <nav className="hidden items-center gap-8 md:flex" aria-label="Sections">
          {sections.map((item) => (
            <a key={item.href} href={item.href} className="zl-link text-[13.5px] tracking-[-0.01em]">
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-4">
          <a
            href={GITHUB_HREF}
            target="_blank"
            rel="noopener noreferrer"
            className="zl-link hidden text-[13.5px] tracking-[-0.01em] sm:inline"
          >
            GitHub
          </a>
          {/* The nav CTA is the BUILD path, always. The experience path is
              the hero's job -- putting both here would reintroduce exactly
              the duplication this structure exists to prevent. */}
          <Link href={BUILD_HREF} className="zl-btn zl-btn--ghost zl-btn--sm">
            {BUILD_LABEL} <span aria-hidden>&rarr;</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
