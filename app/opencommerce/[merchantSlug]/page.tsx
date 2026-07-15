'use client';

/* Merchant control plane — fully generic; the slug selects a merchant
 * created through onboarding. No merchant-specific logic here. */

import { use } from 'react';
import Link from 'next/link';
import MerchantWorkspace from '../_components/workspace';

export default function MerchantWorkspacePage({
  params,
}: {
  params: Promise<{ merchantSlug: string }>;
}) {
  const { merchantSlug } = use(params);
  return (
    <main className="min-h-screen bg-[#FAFAFA] text-zinc-950 antialiased">
      <nav className="sticky top-0 z-40 border-b border-zinc-200 bg-[#FAFAFA]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5" style={{ height: 52 }}>
          <Link href="/opencommerce" className="text-[13.5px] font-semibold tracking-[-0.01em]">
            Zolofy <span className="text-zinc-500">/ OpenCommerce</span>
          </Link>
          <span className="font-mono text-[11.5px] text-zinc-400">workspace · {merchantSlug}</span>
        </div>
      </nav>
      <MerchantWorkspace slug={merchantSlug} />
    </main>
  );
}
