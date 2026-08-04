'use client';

/* Draft-contract preview — renders whatever the merchant's draft
 * contract currently contains. Generic for any slug. */

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import type { CommerceContract } from '../../_lib/types';
import { loadDraft } from '../../_lib/store';
import ContractView from '../../_components/contract-view';
import PilotRuntime from '../../_components/pilot-runtime';

export default function DraftPreviewPage({
  params,
}: {
  params: Promise<{ merchantSlug: string }>;
}) {
  const { merchantSlug } = use(params);
  const [contract, setContract] = useState<CommerceContract | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setContract(loadDraft(merchantSlug));
    setLoaded(true);
  }, [merchantSlug]);

  return (
    <main className="min-h-screen bg-[#FAFAFA] text-zinc-950 antialiased">
      <nav className="sticky top-0 z-40 border-b border-zinc-200 bg-[#FAFAFA]/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5" style={{ height: 52 }}>
          <Link href={`/opencommerce/${merchantSlug}`} className="text-[13.5px] font-semibold tracking-[-0.01em]">
            ← Workspace <span className="text-zinc-500">/ {merchantSlug}</span>
          </Link>
          <span className="font-mono text-[11.5px] text-zinc-400">draft preview</span>
        </div>
      </nav>
      <div className="mx-auto max-w-5xl px-5 py-8">
        {!loaded ? (
          <p className="py-16 text-center font-mono text-[12px] text-zinc-400">loading draft…</p>
        ) : contract ? (
          <>
            <div className="mb-8">
              <PilotRuntime contract={contract} channel="draft" />
            </div>
            <ContractView contract={contract} mode="preview" />
          </>
        ) : (
          <div className="py-16 text-center">
            <p className="font-mono text-[12px] text-zinc-400">no draft contract</p>
            <p className="mt-2 text-[13px] text-zinc-500">
              No merchant “{merchantSlug}” exists in this browser.{' '}
              <Link href="/opencommerce#merchants" className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2">
                Create it through onboarding.
              </Link>
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
