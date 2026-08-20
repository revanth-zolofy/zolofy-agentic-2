'use client';

/* ------------------------------------------------------------------ */
/*  /q/[id] — the trust and decision surface.                          */
/*                                                                     */
/*  A buyer lands here once Zolofy has already resolved an exact,      */
/*  merchant-authorized offer (minted at /c/[slug]). This page never   */
/*  re-resolves anything: every fact shown is frozen at the moment of  */
/*  resolution, so the price a buyer sees here is the price they can   */
/*  act on, not a live recomputation that might have moved underneath  */
/*  them.                                                              */
/* ------------------------------------------------------------------ */

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import type { MerchantConfig } from '../../opencommerce/_lib/types';
import { fmtMoney } from '../../opencommerce/_lib/types';
import { getMerchant } from '../../opencommerce/_lib/store';
import {
  consume, effectiveStatus, findESkuById, invalidate, msRemaining, recordESku, type ESku,
} from '../../opencommerce/_lib/esku';
import CoreSessionSurface from './_core-session-surface';

/** Core Commerce Session ids are minted as `session:<uuid>`. Anything else
 *  on this route is a browser-local E-SKU id from the legacy flow, which
 *  keeps working untouched alongside the Core-backed surface.
 *
 *  The colon arrives percent-encoded in the route segment, so the id is
 *  decoded before it is classified and before it is handed to the Core
 *  client, which re-encodes it for the API path. */
function decodeRouteId(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

function isCoreSessionId(id: string): boolean {
  return id.startsWith('session:');
}

function monogram(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

function formatResolvedValue(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function TimeRemaining({ ms }: { ms: number }) {
  const minutes = Math.floor(ms / 60000);
  const seconds = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  return <span className="font-zolofy-mono tabular-nums">{minutes}:{seconds}</span>;
}

export default function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const resolved = decodeRouteId(id);
  if (isCoreSessionId(resolved)) return <CoreSessionSurface sessionId={resolved} />;
  return <LegacyESkuPage id={resolved} />;
}

function LegacyESkuPage({ id }: { id: string }) {
  const [esku, setEsku] = useState<ESku | null | undefined>(undefined);
  const [merchant, setMerchant] = useState<MerchantConfig | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const found = findESkuById(id);
    setEsku(found);
    setMerchant(found ? getMerchant(found.merchant_id) : null);
  }, [id]);

  useEffect(() => {
    if (!esku || effectiveStatus(esku, now) !== 'active') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [esku, now]);

  function confirm() {
    if (!esku) return;
    const used = consume(esku);
    recordESku(used);
    setEsku(used);
  }

  function changeRequest() {
    if (esku && esku.status === 'active') {
      recordESku(invalidate(esku));
    }
  }

  const accent = merchant?.theme?.accent ?? '#18181b';
  const status = esku ? effectiveStatus(esku, now) : null;
  const remaining = esku && status === 'active' ? msRemaining(esku, now) : 0;

  return (
    <main className="min-h-dvh bg-[#FAFAF9] text-zinc-950 antialiased">
      {merchant && (
        <header className="border-b border-zinc-200 bg-white">
          <div className="mx-auto flex max-w-2xl items-center gap-3 px-5 py-5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[14px] font-semibold text-white"
              style={{ backgroundColor: accent }}
              aria-hidden
            >
              {monogram(merchant.name)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-semibold tracking-[-0.01em] text-zinc-950">
                {merchant.name}
              </span>
              {merchant.location && (
                <span className="block truncate text-[12.5px] text-zinc-400">{merchant.location}</span>
              )}
            </span>
          </div>
        </header>
      )}

      <div className="mx-auto max-w-2xl px-5 py-9">
        {/* ── loading ── */}
        {esku === undefined && (
          <div className="flex justify-center py-20">
            <div className="h-8 w-8 animate-pulse rounded-full bg-zinc-200" aria-hidden />
          </div>
        )}

        {/* ── not found ── */}
        {esku === null && (
          <div className="py-16 text-center">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
              We couldn&apos;t find this offer
            </h1>
            <p className="mx-auto mt-2 max-w-sm text-[14.5px] leading-relaxed text-zinc-500">
              This link may have expired or the offer was never created in this browser.
            </p>
          </div>
        )}

        {/* ── expired ── */}
        {esku && status === 'expired' && (
          <div className="py-4 text-center">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
              This price has expired
            </h1>
            <p className="mx-auto mt-2 max-w-sm text-[14.5px] leading-relaxed text-zinc-500">
              Offers stay valid for a short window so the price you see is one {merchant?.name ?? 'the merchant'} can
              actually honor. Start a new request to get a fresh one.
            </p>
            {merchant && (
              <Link href={`/c/${merchant.slug}`}
                onClick={changeRequest}
                className="mt-5 inline-flex h-12 items-center rounded-lg px-5 text-[15px] font-medium text-white"
                style={{ backgroundColor: accent }}>
                Start a new request
              </Link>
            )}
          </div>
        )}

        {/* ── invalidated ── */}
        {esku && status === 'invalidated' && (
          <div className="py-4 text-center">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
              This offer is no longer active
            </h1>
            <p className="mx-auto mt-2 max-w-sm text-[14.5px] leading-relaxed text-zinc-500">
              The request behind this price changed. Start a new request to get a current offer.
            </p>
            {merchant && (
              <Link href={`/c/${merchant.slug}`}
                className="mt-5 inline-flex h-12 items-center rounded-lg px-5 text-[15px] font-medium text-white"
                style={{ backgroundColor: accent }}>
                Start a new request
              </Link>
            )}
          </div>
        )}

        {/* ── reviewing: the trust and decision moment ── */}
        {esku && merchant && status === 'active' && (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
                Here is your offer
              </h1>
              <span className="shrink-0 text-[13px] text-zinc-400">
                <TimeRemaining ms={remaining} /> left
              </span>
            </div>
            <p className="mt-2 text-[14.5px] leading-relaxed text-zinc-500">
              Priced from {merchant.name}&apos;s own confirmed rules. Nothing here was estimated by an AI.
            </p>

            {/* your request */}
            <div className="mt-6 rounded-xl border border-zinc-200 bg-white">
              <p className="border-b border-zinc-100 px-5 py-2.5 text-[12.5px] font-medium text-zinc-400">
                Your request
              </p>
              <ul className="divide-y divide-zinc-100">
                {Object.entries(esku.resolved_parameters).map(([key, value]) => (
                  <li key={key} className="flex items-baseline justify-between gap-3 px-5 py-2.5 text-[14px]">
                    <span className="capitalize text-zinc-500">{key.replace(/_/g, ' ')}</span>
                    <span className="font-medium text-zinc-900">{formatResolvedValue(value)}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* how this was calculated */}
            <div className="mt-4 rounded-xl border border-zinc-200 bg-white">
              <p className="border-b border-zinc-100 px-5 py-2.5 text-[12.5px] font-medium text-zinc-400">
                How this was calculated
              </p>
              <div className="divide-y divide-zinc-100">
                {esku.components.map((c) => (
                  <div key={c.slot} className="flex items-baseline justify-between gap-4 px-5 py-3">
                    <span className="min-w-0">
                      <span className="block text-[14.5px] text-zinc-900">{c.name}</span>
                      <span className="block font-zolofy-mono text-[12px] text-zinc-400">{c.basis}</span>
                    </span>
                    <span className="shrink-0 font-zolofy-mono text-[15px] tabular-nums text-zinc-900">
                      {fmtMoney(c.amount, esku.currency)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex items-baseline justify-between gap-4 border-t border-zinc-200 px-5 py-3.5">
                <span className="text-[15px] font-medium text-zinc-900">Total</span>
                <span className="font-zolofy-mono text-[19px] font-semibold tabular-nums text-zinc-950">
                  {fmtMoney(esku.price, esku.currency)}
                </span>
              </div>
            </div>

            {/* applied */}
            <div className="mt-4 rounded-xl border border-zinc-200 bg-white px-5 py-4">
              <p className="text-[12.5px] font-medium text-zinc-400">Applied</p>
              <ul className="mt-2 space-y-1.5">
                {esku.applied.map((item) => (
                  <li key={item} className="flex items-baseline gap-2 text-[13.5px] text-zinc-700">
                    <span className="text-emerald-600">✓</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {/* important merchant rules */}
            {esku.policies.length > 0 && (
              <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50/60 px-5 py-4">
                <p className="text-[12.5px] font-medium text-zinc-400">Good to know</p>
                <ul className="mt-2 space-y-1.5">
                  {esku.policies.map((p) => (
                    <li key={p.name} className="text-[13.5px] leading-relaxed text-zinc-600">
                      <span className="font-medium text-zinc-800">{p.name}.</span> {p.summary}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* decision */}
            <div className="mt-6 flex flex-wrap gap-2.5">
              <button type="button" onClick={confirm}
                className="h-12 rounded-lg px-5 text-[15px] font-medium text-white" style={{ backgroundColor: accent }}>
                Confirm and continue to {merchant.name}
              </button>
              <Link href={`/c/${merchant.slug}`} onClick={changeRequest}
                className="flex h-12 items-center rounded-lg border border-zinc-200 bg-white px-4 text-[15px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50">
                Change my request
              </Link>
            </div>
          </>
        )}

        {/* ── confirmed: handoff + trace receipt ── */}
        {esku && merchant && status === 'consumed' && (
          <>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
              You&apos;re ready to check out with {merchant.name}
            </h1>
            <p className="mt-2 text-[14.5px] leading-relaxed text-zinc-500">
              Your offer is locked in and has been handed to {merchant.name} to complete. Payment is
              taken by {merchant.name}, not here.
            </p>

            <div className="mt-6 rounded-xl border border-zinc-200 bg-white">
              <div className="flex items-baseline justify-between gap-4 border-b border-zinc-100 px-5 py-3.5">
                <span className="text-[14px] text-zinc-500">Total</span>
                <span className="font-zolofy-mono text-[19px] font-semibold tabular-nums text-zinc-950">
                  {fmtMoney(esku.price, esku.currency)}
                </span>
              </div>
              <div className="divide-y divide-zinc-100">
                {esku.components.map((c) => (
                  <div key={c.slot} className="flex items-baseline justify-between gap-4 px-5 py-2.5">
                    <span className="min-w-0">
                      <span className="block text-[14px] text-zinc-900">{c.name}</span>
                      <span className="block font-zolofy-mono text-[11.5px] text-zinc-400">{c.basis}</span>
                    </span>
                    <span className="shrink-0 font-zolofy-mono text-[14px] tabular-nums text-zinc-700">
                      {fmtMoney(c.amount, esku.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {esku.checkout.url && (
              <a
                href={esku.checkout.url.includes('://') ? esku.checkout.url : `https://${esku.checkout.url}`}
                target="_blank" rel="noreferrer"
                className="mt-4 inline-flex h-12 items-center rounded-lg px-5 text-[15px] font-medium text-white"
                style={{ backgroundColor: accent }}>
                Continue to {merchant.name}
              </a>
            )}

            <div className="mt-6 rounded-xl border border-zinc-200 bg-zinc-50/60">
              <p className="border-b border-zinc-200 px-5 py-2.5 text-[12.5px] font-medium text-zinc-400">
                Your receipt
              </p>
              <dl className="divide-y divide-zinc-100">
                {[
                  ['Offer', esku.id],
                  ['Checkout reference', esku.checkout.reference],
                  ['Trace', esku.trace_id],
                  ['Issued', new Date(esku.created_at).toLocaleString()],
                  ['Price valid until', new Date(esku.expires_at).toLocaleString()],
                  ['Terms version', `${merchant.name} v${esku.contract_version}`],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-4 px-5 py-2.5">
                    <dt className="text-[13px] text-zinc-500">{k}</dt>
                    <dd className="font-zolofy-mono text-[12.5px] tabular-nums text-zinc-800">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <Link href={`/c/${merchant.slug}`}
              className="mt-5 inline-flex h-11 items-center rounded-lg border border-zinc-200 bg-white px-4 text-[14.5px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50">
              Start another request
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
