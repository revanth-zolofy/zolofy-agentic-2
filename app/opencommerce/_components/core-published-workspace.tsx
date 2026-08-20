'use client';

/* ------------------------------------------------------------------ */
/*  Merchant workspace hydrated from Core.                             */
/*                                                                     */
/*  Shown when this browser holds no local draft for a merchant that   */
/*  IS published in Core. Core is the authority for published merchant */
/*  identity and contract state, so an empty browser is not a reason   */
/*  to pretend the merchant does not exist.                            */
/*                                                                     */
/*  Deliberately read-only for contract content. Editing offerings     */
/*  requires the authoring draft, which lives in the browser and       */
/*  cannot be reconstructed from the published projection without      */
/*  guessing. Rather than fabricate an editable draft that could       */
/*  overwrite a published contract, this view exposes only what Core   */
/*  can answer for: identity, published state, and the operations that */
/*  read or approve — Test Resolution and merchant approval.           */
/* ------------------------------------------------------------------ */

import Link from 'next/link';
import type { CommerceContractV0 } from '../../../packages/opencommerce-core/src/index';
import { describePublishedContract } from '../_lib/merchant-lab-resolution';
import TestResolutionPanel from './test-resolution-panel';

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-[12.5px]">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className={`min-w-0 truncate text-right ${mono ? 'font-mono text-[11.5px] text-zinc-600' : 'font-medium text-zinc-900'}`}>
        {value}
      </dd>
    </div>
  );
}

export default function CorePublishedWorkspace({
  slug,
  contract,
  adminPassword,
  onAdminPasswordChange,
}: {
  readonly slug: string;
  readonly contract: CommerceContractV0;
  readonly adminPassword: string;
  readonly onAdminPasswordChange: (value: string) => void;
}) {
  const identity = describePublishedContract(contract);

  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] text-zinc-400">
            merchant workspace · <span className="text-zinc-600">{slug}</span>
          </p>
          <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
            {identity.merchant_name}
          </h1>
          <p className="mt-1 font-mono text-[11px] text-zinc-400">
            {identity.contract_id}
            {identity.flow_label === null ? '' : ` · ${identity.flow_label}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-emerald-50 px-2 py-1 font-mono text-[11px] text-emerald-700">
            Core: published v{identity.version}
          </span>
          <span className="rounded bg-zinc-100 px-2 py-1 font-mono text-[11px] text-zinc-600">
            no local draft
          </span>
          <Link
            href={`/c/${slug}`}
            className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-[12.5px] font-medium leading-8 text-zinc-700 hover:border-zinc-300"
          >
            Open buyer link
          </Link>
        </div>
      </div>

      <div className="mb-5 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3">
        <p className="text-[13px] font-semibold text-sky-900">Loaded from Core, not from this browser</p>
        <p className="mt-1 max-w-3xl text-[12px] leading-relaxed text-sky-800">
          This merchant has a published Commerce Contract in Core, but this browser holds no
          authoring draft for it. You can test resolution and approve offers here, because those
          read and act on the published contract. Editing offerings needs the authoring draft —
          open this merchant in the browser where it was created, or start a new draft through
          onboarding. Nothing here can overwrite what is published.
        </p>
      </div>

      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-zinc-200 bg-white p-4">
          <h2 className="text-[13.5px] font-semibold text-zinc-950">Published contract</h2>
          <dl className="mt-2 divide-y divide-zinc-100">
            <Row label="Merchant" value={identity.merchant_id} mono />
            <Row label="Contract" value={identity.contract_id} mono />
            <Row label="Version" value={String(identity.version)} mono />
            <Row label="Status" value="published" />
            <Row label="Offerings" value={String(identity.offering_count)} />
            <Row label="Offer expiry" value={`${identity.quote_ttl_seconds}s (system policy)`} />
          </dl>
          <p className="mt-2 break-all font-mono text-[10.5px] leading-relaxed text-zinc-400">
            {identity.contract_hash}
          </p>
        </section>

        <section className="rounded-lg border border-zinc-200 bg-white p-4">
          <h2 className="text-[13.5px] font-semibold text-zinc-950">Published offerings</h2>
          <p className="mt-1 text-[12px] text-zinc-500">
            Read-only projection of the contract Core holds.
          </p>
          <div className="mt-2 divide-y divide-zinc-100">
            {contract.offerings.items.map((item) => (
              <div key={item.id} className="py-1.5">
                <p className="text-[12.5px] font-medium text-zinc-900">{item.id}</p>
                <p className="font-mono text-[11px] text-zinc-400">{item.type}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mb-5 rounded-lg border border-zinc-200 bg-white p-4">
        <label className="block max-w-sm">
          <span className="mb-1 block text-[11.5px] font-medium text-zinc-500">
            Server administrator password
          </span>
          <input
            type="password"
            value={adminPassword}
            onChange={(event) => onAdminPasswordChange(event.target.value)}
            placeholder="Required to approve"
            className="h-9 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400"
          />
        </label>
      </div>

      <TestResolutionPanel
        merchantSlug={slug}
        fields={identity.fields}
        adminPassword={adminPassword}
        published
      />
    </div>
  );
}
