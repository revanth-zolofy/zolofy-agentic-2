import type { Metadata } from 'next';
import Link from 'next/link';

import './theme.css';
import './walkthrough.css';
import { GITHUB_HREF } from '../_landing/links';
import { zolofyFontVars } from '../opencommerce/_lib/fonts';
import AuthorityStage from './_components/authority';
import ExecutionStage from './_components/execution';
import WalkthroughFooter from './_components/footer';
import Inspect from './_components/inspect';
import WalkthroughNav from './_components/nav';
import Resolution from './_components/resolution';
import TraceStage from './_components/trace';
import { loadContract, loadRecordedSession } from './_lib/projection';
import { resolveNights } from './_lib/resolve-action';

export const metadata: Metadata = {
  title: 'Zolofy — guided walkthrough',
  description:
    'One real transaction, end to end: a buyer request resolved against a merchant contract, approved, authorized, executed and traced.',
};

/* Authoritative Core state must never be served from a build-time cache. */
export const dynamic = 'force-dynamic';

const STEPS = [
  ['#buyer-request', '01', 'Request'],
  ['#resolved-offer', '02', 'Offer'],
  ['#commercial-authority', '03', 'Authority'],
  ['#execution', '04', 'Execution'],
  ['#commerce-trace', '05', 'Trace'],
] as const;

function Unavailable({ title, body }: { readonly title: string; readonly body: string }) {
  return (
    <div className="wt-panel max-w-[38rem] overflow-hidden border-dashed p-6">
      <p className="text-[15px] font-medium tracking-[-0.015em] text-[color:var(--wt-text)]">{title}</p>
      <p className="wt-body mt-2 text-[13.5px]">{body}</p>
    </div>
  );
}

/**
 * The guided walkthrough.
 *
 * A Server Component that reads Core directly through the application layer,
 * so nothing new is exposed publicly and the page's first paint already
 * carries authoritative state. The only client code is the nights control,
 * whose action runs the pure resolver and writes nothing.
 *
 * Two independent failures are reported honestly rather than papered over:
 * if the published contract cannot be reached the interactive half says so,
 * and if the pinned session cannot be loaded the recorded half says so. A
 * page about commercial truth may not substitute a stale copy of it.
 */
export default async function WalkthroughPage() {
  const [contractLoad, recordedLoad] = await Promise.all([
    loadContract(),
    loadRecordedSession(),
  ]);

  const initialResolve = contractLoad.ok ? await resolveNights(3) : null;

  return (
    <div className={`wt ${zolofyFontVars} min-h-screen`}>
      <WalkthroughNav />

      <main>
        <header className="wt-section relative overflow-hidden pt-10 pb-14 sm:pt-14 sm:pb-16">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(900px 380px at 14% 0%, var(--wt-accent-soft), transparent 68%)',
            }}
          />
          <div className="wt-wrap relative">
            <p className="wt-eyebrow">
              <span className="wt-dot" style={{ background: 'var(--wt-accent)' }} aria-hidden />
              Guided walkthrough
            </p>
            <h1 className="wt-h1 mt-6 max-w-[16ch]">One transaction, end to end.</h1>
            <p className="wt-lede mt-6">
              A buyer request resolved against a real merchant contract, approved by the merchant,
              authorized by the buyer, executed, and recorded. Every number and every state on this
              page is read from the running system.
            </p>

            <nav className="mt-8 flex flex-wrap gap-2" aria-label="Jump to a stage">
              {STEPS.map(([href, n, label]) => (
                <a
                  key={href}
                  href={href}
                  className="inline-flex items-center gap-2 rounded-full border border-[color:var(--wt-border-2)] bg-white px-3.5 py-1.5 text-[12.5px] font-medium tracking-[-0.008em] text-[color:var(--wt-text-2)] shadow-[var(--wt-shadow-sm)] transition-colors hover:border-[color:var(--wt-accent-border)] hover:text-[color:var(--wt-accent-ink)]"
                >
                  <span className="wt-mono text-[10.5px] text-[color:var(--wt-text-4)]">{n}</span>
                  {label}
                </a>
              ))}
            </nav>

            <ul className="mt-9 flex flex-wrap gap-x-6 gap-y-2 border-t border-[color:var(--wt-border)] p-0 pt-5 text-[12px] text-[color:var(--wt-text-4)]">
              <li>Technical preview.</li>
              <li>Synthetic merchant.</li>
              <li>Mock execution.</li>
              <li>No real payments.</li>
            </ul>
          </div>
        </header>

        <div className="wt-wrap pb-24">
          {contractLoad.ok && initialResolve !== null ? (
            <Resolution contract={contractLoad.contract} initial={initialResolve} />
          ) : (
            <div className="mb-16">
              <Unavailable
                title="Live commerce resolution temporarily unavailable."
                body="The authoritative published Commerce Contract could not be reached, so no price can be shown. Nothing is served from a cached copy: a stale contract is not commercial truth."
              />
            </div>
          )}

          {recordedLoad.ok ? (
            <>
              <AuthorityStage session={recordedLoad.session} />
              <ExecutionStage session={recordedLoad.session} />
              <TraceStage session={recordedLoad.session} />
              <div className="mt-14 md:pl-[4.625rem]">
                <Inspect session={recordedLoad.session} />
              </div>
            </>
          ) : (
            <Unavailable
              title="Recorded walkthrough temporarily unavailable."
              body={
                recordedLoad.reason === 'unconfigured'
                  ? 'No canonical demo session is pinned for this deployment. The recorded lifecycle is shown only for the exact session it was prepared from — never for a substitute transaction.'
                  : 'The canonical demo session could not be read from Core. It is deliberately not replaced with another transaction.'
              }
            />
          )}

          <nav
            className="mt-16 flex flex-wrap items-center gap-3 border-t border-[color:var(--wt-border)] pt-10 md:pl-[4.625rem]"
            aria-label="Go deeper"
          >
            <Link href="/app/walkthrough-inn" className="wt-btn wt-btn--ghost">
              Inspect Merchant Lab <span aria-hidden>&rarr;</span>
            </Link>
            <Link href="/#architecture" className="wt-btn wt-btn--ghost">
              View architecture <span aria-hidden>&rarr;</span>
            </Link>
            <a
              href={GITHUB_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="wt-btn wt-btn--ghost"
            >
              View on GitHub <span aria-hidden>&#8599;</span>
            </a>
          </nav>

          <p className="mt-6 max-w-[62ch] text-[12px] leading-relaxed text-[color:var(--wt-text-4)] md:pl-[4.625rem]">
            Merchant Lab is the deeper merchant and operator surface, not the public demo. Walkthrough
            Inn is a fictional merchant with synthetic pricing; execution runs through a mock adapter
            and moves no money.
          </p>
        </div>
      </main>

      <WalkthroughFooter />
    </div>
  );
}
