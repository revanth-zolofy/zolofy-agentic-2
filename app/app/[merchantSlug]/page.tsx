'use client';

/* Merchant Lab — the merchant's commerce control plane, and the canonical
 * home of the workspace that used to live at /opencommerce/[merchantSlug].
 *
 * This is a ROUTE MOVE, not a reimplementation: it renders the exact same
 * server-backed `MerchantWorkspace` component, with the same persisted
 * draft, the same authority gates and the same publish lifecycle. Nothing
 * about Merchant Lab's internals changed.
 *
 * The framing did: this is now understood as the control plane for the
 * Vibe Shopping experience the merchant's own customers use, so the
 * primary outward journey from here is Preview.
 */

import { use } from 'react';
import Link from 'next/link';
import MerchantWorkspace from '../../opencommerce/_components/workspace';

export default function MerchantLabPage({
  params,
}: {
  params: Promise<{ merchantSlug: string }>;
}) {
  const { merchantSlug } = use(params);
  return (
    <main className="min-h-screen bg-[#FAFAFA] text-zinc-950 antialiased">
      <nav className="sticky top-0 z-40 border-b border-zinc-200 bg-[#FAFAFA]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5" style={{ height: 52 }}>
          <Link href="/app" className="text-[13.5px] font-semibold tracking-[-0.01em]">
            Zolofy <span className="text-zinc-500">/ Merchant Lab</span>
          </Link>
          <div className="flex items-center gap-4">
            <span className="hidden font-mono text-[11.5px] text-zinc-400 sm:inline">
              workspace · {merchantSlug}
            </span>
            {/* The point of the whole workspace: see what the buyer sees. */}
            <Link
              href={`/vibe/${merchantSlug}`}
              className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-[12.5px] font-medium text-zinc-800 transition-colors hover:border-zinc-400"
            >
              Preview Vibe Shopping →
            </Link>
          </div>
        </div>
      </nav>
      <MerchantWorkspace slug={merchantSlug} />
    </main>
  );
}
