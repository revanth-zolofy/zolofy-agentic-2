import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

import MerchantOnboarding from '../opencommerce/_components/onboarding';
import { zolofyFontVars } from '../opencommerce/_lib/fonts';
import { EXPERIENCE_VIBE_HREF } from '../_landing/links';

/**
 * "Build your own" — the canonical entry point from buyer mindset to
 * merchant mindset.
 *
 * This is the SAME onboarding pipeline that previously lived at
 * /opencommerce, moved rather than rebuilt: it still produces a persisted,
 * server-backed Merchant Lab draft through the existing draft mechanisms,
 * and it still finishes by handing the merchant to their workspace. Only
 * the URL and the surrounding navigation changed.
 *
 * /opencommerce is now reserved for the public explanation of the runtime,
 * and the merchant area is /app.
 */
export const metadata: Metadata = {
  title: 'Build your commerce — Zolofy',
  description:
    'Describe how your business sells. Zolofy turns it into a commerce definition your '
    + 'customers can shop conversationally, with every price resolved by your own rules.',
};

export default function CreatePage() {
  return (
    <div className={`zolofy-surface min-h-screen bg-white text-zinc-950 ${zolofyFontVars}`}>
      <header className="sticky top-0 z-50 border-b border-zinc-200/80 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Zolofy home">
            <Image src="/Z_ICON.png" alt="" width={28} height={28} priority className="rounded-[7px]" />
            <span className="text-[15px] font-semibold tracking-[-0.025em]">Zolofy</span>
          </Link>

          <nav className="flex items-center gap-5 text-[13px] text-zinc-600 sm:gap-7" aria-label="Main navigation">
            <Link href="/" className="transition-colors hover:text-zinc-950">
              Overview
            </Link>
            {/* Only offered when a real merchant has been nominated as the
                showcase. With none configured there is no example to show,
                and inventing one is exactly what this product forbids. */}
            {EXPERIENCE_VIBE_HREF !== null && (
              <Link href={EXPERIENCE_VIBE_HREF} className="transition-colors hover:text-zinc-950">
                See an example
              </Link>
            )}
            <Link href="/app" className="font-medium text-zinc-900 transition-colors hover:text-black">
              Merchant Lab
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <MerchantOnboarding />
      </main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-5 py-8 text-[12px] text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-10">
          <span>&copy; 2026 Zolofy. Merchant-approved commerce.</span>
          <span>The agent can sell, but it cannot invent commerce.</span>
        </div>
      </footer>
    </div>
  );
}
