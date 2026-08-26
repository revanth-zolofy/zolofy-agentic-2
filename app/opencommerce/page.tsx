import Image from 'next/image';
import Link from 'next/link';

import {
  BUILD_HREF,
  BUILD_LABEL,
  EXPERIENCE_VIBE_HREF,
  EXPERIENCE_VIBE_LABEL,
} from '../_landing/links';

/**
 * OpenCommerce — the public explanation of the runtime underneath both
 * product surfaces.
 *
 * This route used to be merchant onboarding. Onboarding moved to /create
 * (the public "build yours" funnel) and the merchant area is now /app, so
 * this path is free to be what its name promises.
 *
 * Deliberately shallow. This pass fixes journey and routing only; the real
 * developer/architecture pages (/developers, /architecture) are reserved
 * and not built yet. This exists so the reserved path is not squatted by
 * onboarding and so nothing in the funnel dead-ends.
 */
export const metadata = {
  title: 'OpenCommerce — the runtime under Zolofy',
  description:
    'OpenCommerce owns the Merchant Commerce Contract, Commerce Session, deterministic '
    + 'resolution, merchant approval, buyer authorization, signed mandates and the Commerce Trace.',
};

const OWNS = [
  ['Merchant Commerce Contract', 'What the merchant sells, and the rules that decide what an offer may be.'],
  ['Commerce Session', 'One buyer, one intent, one durable record of what was asked and answered.'],
  ['Deterministic resolution', 'The same contract and the same inputs always produce the same offer.'],
  ['Quote / resolved offer', 'A priced offer bound to an exact contract version and hash.'],
  ['Merchant approval', 'The merchant stands behind the terms before anything is authorizable.'],
  ['Buyer authorization', 'A one-time grant the buyer redeems — never the agent, never the model.'],
  ['Signed mandate', 'What was authorized, cryptographically bound and time-limited.'],
  ['Execution & Commerce Trace', 'What was actually done, and the ordered evidence of why it was allowed.'],
] as const;

export default function OpenCommercePage() {
  return (
    <div className="min-h-screen bg-white text-zinc-950">
      <header className="sticky top-0 z-50 border-b border-zinc-200/80 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Zolofy home">
            <Image src="/Z_ICON.png" alt="" width={28} height={28} priority className="rounded-[7px]" />
            <span className="text-[15px] font-semibold tracking-[-0.025em]">Zolofy</span>
          </Link>
          <nav className="flex items-center gap-5 text-[13px] text-zinc-600 sm:gap-7" aria-label="Main navigation">
            {EXPERIENCE_VIBE_HREF !== null && (
              <Link href={EXPERIENCE_VIBE_HREF} className="transition-colors hover:text-zinc-950">
                {EXPERIENCE_VIBE_LABEL}
              </Link>
            )}
            <Link href={BUILD_HREF} className="font-medium text-zinc-900 transition-colors hover:text-black">
              {BUILD_LABEL}
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-20 sm:px-8">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
          The runtime
        </p>
        <h1 className="mt-4 text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] text-zinc-950 sm:text-[44px]">
          OpenCommerce
        </h1>
        <p className="mt-5 max-w-2xl text-[16px] leading-[1.6] text-zinc-600">
          Merchants define commerce in Merchant Lab. Buyers describe intent in Vibe Shopping.
          OpenCommerce is the runtime between them — the part that decides what is actually
          true, and refuses anything a model merely proposed.
        </p>

        <div className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
          {OWNS.map(([title, body]) => (
            <div key={title}>
              <h2 className="text-[14px] font-semibold text-zinc-950">{title}</h2>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-600">{body}</p>
            </div>
          ))}
        </div>

        <div className="mt-12 rounded-xl border border-zinc-200 bg-zinc-50/60 p-6">
          <p className="text-[15px] font-medium leading-relaxed text-zinc-900">
            AI may interpret intent, extract requirements, clarify and explain. It may never
            invent price, availability, policy, configuration or authorization.
          </p>
          <p className="mt-3 text-[13.5px] text-zinc-600">
            The agent can sell. It cannot invent commerce.
          </p>
        </div>

        <div className="mt-10 flex flex-wrap gap-3">
          <Link
            href={EXPERIENCE_VIBE_HREF ?? BUILD_HREF}
            className="inline-flex h-11 items-center rounded-lg bg-zinc-950 px-5 text-[14px] font-medium text-white transition-colors hover:bg-black"
          >
            {EXPERIENCE_VIBE_HREF === null ? BUILD_LABEL : 'See it resolve an offer'} &rarr;
          </Link>
          <Link
            href={BUILD_HREF}
            className="inline-flex h-11 items-center rounded-lg border border-zinc-300 px-5 text-[14px] font-medium text-zinc-800 transition-colors hover:border-zinc-400"
          >
            {BUILD_LABEL} →
          </Link>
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
