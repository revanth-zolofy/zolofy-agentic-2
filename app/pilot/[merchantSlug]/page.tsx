'use client';

/* Public pilot — renders the merchant's PUBLISHED contract only.
 * Unpublished merchants show a draft-status placeholder. Generic for
 * any slug; no merchant-specific logic. */

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import type { CommerceContract, MerchantConfig } from '../../opencommerce/_lib/types';
import { getMerchant, loadPublished } from '../../opencommerce/_lib/store';
import ContractView from '../../opencommerce/_components/contract-view';
import PilotRuntime from '../../opencommerce/_components/pilot-runtime';

export default function PilotPage({
  params,
}: {
  params: Promise<{ merchantSlug: string }>;
}) {
  const { merchantSlug } = use(params);
  const [contract, setContract] = useState<CommerceContract | null>(null);
  const [merchant, setMerchant] = useState<MerchantConfig | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setContract(loadPublished(merchantSlug));
    setMerchant(getMerchant(merchantSlug));
    setLoaded(true);
  }, [merchantSlug]);

  return (
    <main className="min-h-screen bg-[#FAFAFA] text-zinc-950 antialiased">
      <nav className="sticky top-0 z-40 border-b border-zinc-200 bg-[#FAFAFA]/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5" style={{ height: 52 }}>
          <span className="text-[13.5px] font-semibold tracking-[-0.01em]">
            {merchant?.name ?? 'Pilot'} <span className="text-zinc-500">· pilot</span>
          </span>
          <span className="font-mono text-[11.5px] text-zinc-400">demo · no real bookings or payments</span>
        </div>
      </nav>
      <div className="mx-auto max-w-5xl px-5 py-8">
        {!loaded ? (
          <p className="py-16 text-center font-mono text-[12px] text-zinc-400">loading pilot…</p>
        ) : contract ? (
          <>
            <PilotRuntime contract={contract} channel="published" />
            <details className="mx-auto mt-8 max-w-2xl">
              <summary className="cursor-pointer text-[13px] font-medium text-zinc-500 hover:text-zinc-800">
                Browse the full catalog
              </summary>
              <div className="mt-4">
                <ContractView contract={contract} mode="pilot" />
              </div>
            </details>
          </>
        ) : merchant ? (
          <div className="py-16 text-center">
            <span className="rounded bg-amber-50 px-2 py-1 font-mono text-[11px] font-medium text-amber-700">
              pilot status: draft
            </span>
            <h1 className="mt-3 text-[20px] font-semibold text-zinc-950">{merchant.name}</h1>
            <p className="mx-auto mt-2 max-w-md text-[13px] leading-relaxed text-zinc-500">
              This pilot has not been published yet. The merchant is still confirming its draft
              contract in the workspace.
            </p>
            <Link href={`/opencommerce/${merchantSlug}`}
              className="mt-5 inline-flex h-9 items-center rounded-md border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-700 hover:border-zinc-300">
              Open workspace
            </Link>
          </div>
        ) : (
          <div className="py-16 text-center">
            <p className="font-mono text-[12px] text-zinc-400">pilot not found</p>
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
