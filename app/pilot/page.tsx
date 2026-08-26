import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

import { zolofyFontVars } from '../opencommerce/_lib/fonts';
import {
  BUILD_HREF,
  BUILD_LABEL,
  EXPERIENCE_VIBE_HREF,
  EXPERIENCE_VIBE_LABEL,
} from '../_landing/links';

/**
 * Pilot conversion — the last step of the launch journey.
 *
 * Reached after the visitor has experienced Vibe Shopping, understood that
 * the merchant's rules decided the commerce, and seen or built a workspace
 * of their own. This route is deliberately plain for now: the journey
 * architecture is what this pass is fixing, and the visual design comes
 * later.
 *
 * `/pilot/[merchantSlug]` is a separate, frozen legacy surface and is
 * unaffected by this page existing at the parent path.
 */
export const metadata: Metadata = {
  title: 'Apply for pilot access — Zolofy',
  description:
    'Zolofy is onboarding a small number of merchants whose pricing is calculated rather '
    + 'than listed. Apply for pilot access.',
};

const STEPS: readonly (readonly [string, string, string, string])[] = [
  ['Experience it', 'See what your customer would see, and what the merchant controls.',
    EXPERIENCE_VIBE_HREF ?? BUILD_HREF,
    EXPERIENCE_VIBE_HREF === null ? BUILD_LABEL : EXPERIENCE_VIBE_LABEL],
  ['Build it', 'Define how your business sells, and preview the result.', BUILD_HREF, BUILD_LABEL],
];

export default function PilotPage() {
  return (
    <div className={`zolofy-surface min-h-screen bg-white text-zinc-950 ${zolofyFontVars}`}>
      <header className="sticky top-0 z-50 border-b border-zinc-200/80 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Zolofy home">
            <Image src="/Z_ICON.png" alt="" width={28} height={28} priority className="rounded-[7px]" />
            <span className="text-[15px] font-semibold tracking-[-0.025em]">Zolofy</span>
          </Link>
          <Link href={BUILD_HREF} className="text-[13px] text-zinc-600 transition-colors hover:text-zinc-950">
            {BUILD_LABEL}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-20 sm:px-8">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
          Pilot access
        </p>
        <h1 className="mt-4 text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] text-zinc-950 sm:text-[44px]">
          Put your own commerce behind an AI that cannot invent it.
        </h1>
        <p className="mt-5 max-w-2xl text-[16px] leading-[1.6] text-zinc-600">
          Zolofy is onboarding a small number of merchants whose price depends on what the
          customer actually needs — equipment, leasing, contracting, events, services. You define
          the commerce. The agent sells it. It cannot make any of it up.
        </p>

        <div className="mt-10 rounded-xl border border-zinc-200 bg-zinc-50/60 p-6">
          <h2 className="text-[15px] font-semibold text-zinc-950">Apply for pilot access</h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-600">
            Pilot applications are handled directly during this preview. Email us what your
            business sells and how pricing is decided today, and we will set up your workspace
            with you.
          </p>
          <a
            href="mailto:pilot@zolofy.co?subject=Zolofy%20pilot%20access"
            className="mt-5 inline-flex h-11 items-center rounded-lg bg-zinc-950 px-5 text-[14px] font-medium text-white transition-colors hover:bg-black"
          >
            Apply for pilot access →
          </a>
          <p className="mt-3 text-[12px] text-zinc-500">
            No payment integration, no live availability and no production traffic during the
            technical preview.
          </p>
        </div>

        <div className="mt-12">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
            Not ready yet?
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {STEPS.map(([title, body, href, cta]) => (
              <div key={title} className="rounded-xl border border-zinc-200 p-5">
                <h3 className="text-[14px] font-semibold text-zinc-950">{title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-600">{body}</p>
                <Link
                  href={href}
                  className="mt-3 inline-flex text-[13px] font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-4 hover:decoration-zinc-900"
                >
                  {cta} →
                </Link>
              </div>
            ))}
          </div>
        </div>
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
