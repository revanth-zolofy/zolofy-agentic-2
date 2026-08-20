'use client';

/* ------------------------------------------------------------------ */
/*  OpenCommerce Link — the buyer-facing commerce surface.             */
/*                                                                     */
/*  Renders entirely from the merchant's PUBLISHED Commerce Contract:  */
/*  identity, theme tokens, offerings, flow variables, rules and       */
/*  policies. Resolution goes through the shared resolver — this file  */
/*  contains no merchant-specific logic and no slug conditions.        */
/*                                                                     */
/*  Owns intent capture only (request → missing details). A resolved,  */
/*  merchant-authorized offer hands off to /q/[id] — the trust and     */
/*  confirmation surface — so the decision moment gets its own,        */
/*  focused page instead of living inside this flow.                   */
/*                                                                     */
/*  Nothing is priced that the merchant has not confirmed.             */
/* ------------------------------------------------------------------ */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CommerceContract, FlowVariable, PilotFlow } from '../_lib/types';
import {
  missingRequired, parseIntent, resolveOffer, type ResolvedOffer, type VarMap,
} from '../_lib/resolver';
import { checkAuthorisation, mintESku, recordESku, type ESku } from '../_lib/esku';

type Stage = 'intent' | 'clarify' | 'resolving';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

export default function CommerceSurface({ contract }: { contract: CommerceContract }) {
  const merchant = contract.merchant;
  const accent = merchant.theme?.accent ?? '#18181b';
  const flows = merchant.flows ?? [];
  const router = useRouter();

  const [flowKey, setFlowKey] = useState(flows[0]?.key ?? '');
  const [stage, setStage] = useState<Stage>('intent');
  const [intentText, setIntentText] = useState('');
  const [vars, setVars] = useState<VarMap>({});
  const [parsedKeys, setParsedKeys] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const mintedFor = useRef<string | null>(null);

  const flow: PilotFlow | undefined = flows.find((f) => f.key === flowKey) ?? flows[0];

  const offer: ResolvedOffer | null = useMemo(() => {
    if (!flow || stage !== 'resolving') return null;
    return resolveOffer(contract, flow, vars, intentText);
  }, [contract, flow, vars, intentText, stage]);

  const auth = useMemo(() => (offer ? checkAuthorisation(offer) : null), [offer]);

  /* mint once per resolved offer, only when the merchant has confirmed
   * everything it prices, then hand off to the decision surface */
  useEffect(() => {
    if (stage !== 'resolving' || !flow || !offer || !auth?.authorised) return;
    const signature = JSON.stringify([flow.key, vars, offer.lines.map((l) => [l.offeringId, l.amount])]);
    if (mintedFor.current === signature) return;
    mintedFor.current = signature;
    const minted: ESku | null = mintESku(contract, flow, offer, vars);
    if (minted) {
      recordESku(minted);
      router.push(`/q/${minted.id}`);
    }
  }, [stage, flow, offer, auth, contract, vars, router]);

  if (flows.length === 0) {
    return (
      <Shell merchant={merchant} accent={accent}>
        <p className="py-16 text-center text-[15px] text-zinc-500">
          {merchant.name} is not taking requests here yet.
        </p>
      </Shell>
    );
  }

  const missing: FlowVariable[] = flow ? missingRequired(flow, vars) : [];

  function submitIntent() {
    if (!flow || !intentText.trim()) return;
    setFormError(null);
    const parsed = parseIntent(flow, intentText);
    setVars(parsed);
    setParsedKeys(flow.variables.filter((v) => parsed[v.key] !== undefined && v.parse).map((v) => v.key));
    setStage(missingRequired(flow, parsed).length > 0 ? 'clarify' : 'resolving');
  }

  function submitClarify() {
    if (!flow) return;
    const still = missingRequired(flow, vars);
    if (still.length > 0) {
      setFormError(`Please provide ${still.map((v) => v.label.toLowerCase()).join(', ')}.`);
      return;
    }
    setFormError(null);
    setStage('resolving');
  }

  function startOver() {
    mintedFor.current = null;
    setStage('intent');
    setIntentText('');
    setVars({});
    setParsedKeys([]);
    setFormError(null);
  }

  return (
    <Shell merchant={merchant} accent={accent}>
      {/* ── tell us what you need ── */}
      {stage === 'intent' && (
        <div className="mx-auto max-w-2xl">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
            What do you need?
          </h1>
          <p className="mt-2 text-[14.5px] leading-relaxed text-zinc-500">
            Describe it in your own words. We will put together exactly what {merchant.name} can
            offer, at {merchant.name}&apos;s own prices and rules.
          </p>

          {flows.length > 1 && (
            <div className="mt-5 flex flex-wrap gap-1.5">
              {flows.map((f) => (
                <button key={f.key} type="button" onClick={() => setFlowKey(f.key)}
                  className={cls(
                    'rounded-full border px-3.5 py-1.5 text-[13px] transition-colors',
                    f.key === flow?.key ? 'border-transparent text-white' : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                  )}
                  style={f.key === flow?.key ? { backgroundColor: accent } : undefined}>
                  {f.label}
                </button>
              ))}
            </div>
          )}

          <label htmlFor="oc-intent" className="sr-only">Describe what you need</label>
          <textarea
            id="oc-intent"
            value={intentText}
            onChange={(e) => setIntentText(e.target.value)}
            rows={3}
            placeholder="For example: two people, Saturday afternoon, under $150"
            className="mt-5 w-full resize-none rounded-lg border border-zinc-300 bg-white px-4 py-3.5 text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900"
          />
          <button type="button" onClick={submitIntent} disabled={!intentText.trim()}
            className="mt-3.5 h-12 w-full rounded-lg px-5 text-[15px] font-medium text-white transition-opacity disabled:bg-zinc-200 disabled:text-zinc-400 sm:w-auto"
            style={intentText.trim() ? { backgroundColor: accent } : undefined}>
            Continue
          </button>

          {flow?.samplePrompts?.length ? (
            <div className="mt-7 border-t border-zinc-100 pt-5">
              <p className="text-[12.5px] text-zinc-400">Not sure how to start?</p>
              <div className="mt-2.5 flex flex-col gap-2">
                {flow.samplePrompts.slice(0, 3).map((p) => (
                  <button key={p} type="button" onClick={() => setIntentText(p)}
                    className="text-left text-[14px] text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900">
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* ── ask only what is missing ── */}
      {stage === 'clarify' && flow && (
        <div className="mx-auto max-w-2xl">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
            A couple of details
          </h1>
          <p className="mt-2 text-[14.5px] text-zinc-500">
            We picked up what we could from your request.
          </p>

          {parsedKeys.length > 0 && (
            <ul className="mt-5 space-y-1">
              {parsedKeys.map((k) => {
                const v = flow.variables.find((x) => x.key === k);
                if (!v) return null;
                return (
                  <li key={k} className="flex items-baseline justify-between gap-3 border-b border-zinc-100 py-2 text-[14px]">
                    <span className="text-zinc-500">{v.label}</span>
                    <span className="font-medium text-zinc-900">{formatVar(v, vars[k])}</span>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-6 space-y-4">
            {missing.map((v) => (
              <label key={v.key} className="block">
                <span className="mb-1.5 block text-[14.5px] font-medium text-zinc-900">{v.question}</span>
                {v.type === 'select' ? (
                  <select
                    value={String(vars[v.key] ?? '')}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.target.value })}
                    className="h-12 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-[15px] outline-none focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900">
                    <option value="">Select…</option>
                    {(v.options ?? []).map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : v.type === 'boolean' ? (
                  <select
                    value={String(vars[v.key] ?? 'false')}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.target.value === 'true' })}
                    className="h-12 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-[15px] outline-none focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900">
                    <option value="false">No</option>
                    <option value="true">Yes</option>
                  </select>
                ) : (
                  <input
                    type="number" min={v.min} max={v.max}
                    value={String(vars[v.key] ?? '')}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.target.value === '' ? '' : Number(e.target.value) })}
                    className="h-12 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-[15px] outline-none focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900"
                  />
                )}
              </label>
            ))}
          </div>

          {formError && <p className="mt-3 text-[13.5px] text-red-600">{formError}</p>}
          <div className="mt-6 flex flex-wrap gap-2.5">
            <button type="button" onClick={submitClarify}
              className="h-12 rounded-lg px-5 text-[15px] font-medium text-white" style={{ backgroundColor: accent }}>
              See what we can offer
            </button>
            <button type="button" onClick={() => setStage('intent')}
              className="h-12 rounded-lg border border-zinc-200 bg-white px-4 text-[15px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50">
              Back
            </button>
          </div>
        </div>
      )}

      {/* ── resolving: either redirecting to the decision surface, or the
             merchant has not confirmed everything this needs ── */}
      {stage === 'resolving' && flow && offer && auth && (
        <div className="mx-auto max-w-2xl">
          {auth.authorised ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <div className="h-8 w-8 animate-pulse rounded-full" style={{ backgroundColor: accent, opacity: 0.25 }} aria-hidden />
              <p className="text-[14.5px] text-zinc-500">Preparing your offer…</p>
            </div>
          ) : (
            <>
              <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
                We need {merchant.name} to confirm this
              </h1>
              <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
                <p className="text-[14.5px] font-medium text-amber-900">
                  {merchant.name} has not confirmed everything needed to price this request.
                </p>
                <ul className="mt-2.5 space-y-1.5 text-[13.5px] leading-relaxed text-amber-800">
                  {auth.blockers.map((b) => <li key={b}>· {b}</li>)}
                </ul>
                <p className="mt-3 text-[13px] text-amber-700">
                  We will not quote a price the merchant has not approved.
                </p>
              </div>
              <button type="button" onClick={startOver}
                className="mt-5 h-12 rounded-lg border border-zinc-200 bg-white px-4 text-[15px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50">
                Change my request
              </button>
            </>
          )}
        </div>
      )}
    </Shell>
  );
}

/* ── helpers ── */

function formatVar(v: FlowVariable, value: VarMap[string]): string {
  if (v.type === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function monogram(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

function Shell({
  merchant, accent, children,
}: {
  merchant: CommerceContract['merchant'];
  accent: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-dvh bg-[#FAFAF9] text-zinc-950 antialiased">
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

      {merchant.tagline && (
        <p className="mx-auto max-w-2xl px-5 pt-6 text-[14.5px] text-zinc-500">{merchant.tagline}</p>
      )}

      <div className="mx-auto max-w-2xl px-5 py-9">{children}</div>

      <footer className="border-t border-zinc-200">
        <div className="mx-auto max-w-2xl px-5 py-6 text-[12.5px] leading-relaxed text-zinc-400">
          {merchant.disclaimer}
        </div>
      </footer>
    </main>
  );
}
