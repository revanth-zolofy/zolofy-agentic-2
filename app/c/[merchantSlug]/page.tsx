'use client';

/* OpenCommerce Link — public buyer surface for any merchant.
 *
 * Reads the merchant's PUBLISHED Commerce Contract only (the same source
 * /pilot/[merchantSlug] uses) and renders it through the shared, generic
 * commerce surface. No merchant-specific logic and no slug conditions. */

import { use, useEffect, useState } from 'react';
import type { CommerceContract, MerchantConfig } from '../../opencommerce/_lib/types';
import { getMerchant, loadPublished } from '../../opencommerce/_lib/store';
import CommerceSurface from '../../opencommerce/_components/commerce-surface';

export default function CommerceLinkPage({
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

  if (!loaded) {
    return (
      <main className="min-h-screen bg-[#FAFAFA]">
        <p className="px-5 py-24 text-center text-[13px] text-zinc-400">Loading…</p>
      </main>
    );
  }

  if (contract) return <CommerceSurface contract={contract} />;

  /* published contract absent — never fall back to draft data */
  return (
    <main className="min-h-screen bg-[#FAFAFA] text-zinc-950 antialiased">
      <div className="mx-auto max-w-lg px-5 py-24 text-center">
        <h1 className="text-[20px] font-semibold tracking-[-0.015em]">
          {merchant ? `${merchant.name} isn’t open here yet` : 'This link isn’t available'}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-[13.5px] leading-relaxed text-zinc-500">
          {merchant
            ? 'This business is still finalising what it offers. Please check back shortly.'
            : 'We could not find anything at this address.'}
        </p>
      </div>
    </main>
  );
}
