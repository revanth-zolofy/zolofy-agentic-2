'use client';

/* ------------------------------------------------------------------ */
/*  OpenCommerce Link — the buyer-facing commerce surface.             */
/*                                                                     */
/*  Renders entirely from the merchant's PUBLISHED Commerce Contract:  */
/*  identity, theme tokens, offerings, flow variables, rules and       */
/*  policies. Resolution goes through the shared resolver — this file  */
/*  contains no merchant-specific logic and no slug conditions.        */
/*                                                                     */
/*  Nothing is priced that the merchant has not confirmed.             */
/* ------------------------------------------------------------------ */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommerceContract, FlowVariable, PilotFlow } from '../_lib/types';
import { fmtMoney, hexId } from '../_lib/types';
import {
  missingRequired, parseIntent, resolveOffer, type ResolvedOffer, type VarMap,
} from '../_lib/resolver';
import {
  checkAuthorisation, consume, effectiveStatus, invalidate, listESkus, mintESku,
  msRemaining, recordESku, type ESku,
} from '../_lib/esku';

type Stage = 'intent' | 'clarify' | 'offer' | 'receipt';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

export default function CommerceSurface({ contract }: { contract: CommerceContract }) {
  const merchant = contract.merchant;
  const accent = merchant.theme?.accent ?? '#18181b';
  const flows = merchant.flows ?? [];

  const [flowKey, setFlowKey] = useState(flows[0]?.key ?? '');
  const [stage, setStage] = useState<Stage>('intent');
  const [intentText, setIntentText] = useState('');
  const [vars, setVars] = useState<VarMap>({});
  const [parsedKeys, setParsedKeys] = useState<string[]>([]);
  const [esku, setEsku] = useState<ESku | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [sessionId] = useState(() => `${merchant.namespaces.sessions}_${hexId(6)}`);
  const mintedFor = useRef<string | null>(null);

  const flow: PilotFlow | undefined = flows.find((f) => f.key === flowKey) ?? flows[0];

  /* keep expiry live while an offer is on screen */
  useEffect(() => {
    if (stage !== 'offer' || !esku || esku.status !== 'active') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [stage, esku]);

  const offer: ResolvedOffer | null = useMemo(() => {
    if (!flow || (stage !== 'offer' && stage !== 'receipt')) return null;
    return resolveOffer(contract, flow, vars, intentText);
  }, [contract, flow, vars, intentText, stage]);

  const auth = useMemo(() => (offer ? checkAuthorisation(offer) : null), [offer]);

  /* mint once per resolved offer, only when the merchant has confirmed
   * everything it prices */
  useEffect(() => {
    if (stage !== 'offer' || !flow || !offer || !auth?.authorised) return;
    const signature = JSON.stringify([flow.key, vars, offer.lines.map((l) => [l.offeringId, l.amount])]);
    if (mintedFor.current === signature) return;
    const next = mintESku(contract, flow, offer, vars);
    if (next) {
      mintedFor.current = signature;
      recordESku(next);
      setEsku(next);
      setNow(Date.now());
    }
  }, [stage, flow, offer, auth, contract, vars]);

  if (flows.length === 0) {
    return (
      <Shell merchant={merchant} accent={accent}>
        <p className="py-16 text-center text-[14px] text-zinc-500">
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
    setStage(missingRequired(flow, parsed).length > 0 ? 'clarify' : 'offer');
  }

  function submitClarify() {
    if (!flow) return;
    const still = missingRequired(flow, vars);
    if (still.length > 0) {
      setFormError(`Please provide ${still.map((v) => v.label.toLowerCase()).join(', ')}.`);
      return;
    }
    setFormError(null);
    setStage('offer');
  }

  /* changing the request voids any price already quoted */
  function revise(to: Stage) {
    if (esku && esku.status === 'active') {
      const voided = invalidate(esku);
      recordESku(voided);
      setEsku(null);
    }
    mintedFor.current = null;
    setStage(to);
  }

  function accept() {
    if (!esku) return;
    const used = consume(esku);
    recordESku(used);
    setEsku(used);
    setStage('receipt');
  }

  function startOver() {
    revise('intent');
    setIntentText('');
    setVars({});
    setParsedKeys([]);
  }

  const status = esku ? effectiveStatus(esku, now) : null;
  const remaining = esku && status === 'active' ? msRemaining(esku, now) : 0;

  return (
    <Shell merchant={merchant} accent={accent}>
      {/* ── tell us what you need ── */}
      {stage === 'intent' && (
        <div className="mx-auto max-w-2xl">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
            Tell us what you need
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-500">
            Describe it in your own words. We will put together exactly what {merchant.name} can
            offer, at {merchant.name}&apos;s own prices and rules.
          </p>

          {flows.length > 1 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {flows.map((f) => (
                <button key={f.key} type="button" onClick={() => setFlowKey(f.key)}
                  className={cls(
                    'rounded-full border px-3 py-1 text-[12.5px]',
                    f.key === flow?.key ? 'border-transparent text-white' : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                  )}
                  style={f.key === flow?.key ? { backgroundColor: accent } : undefined}>
                  {f.label}
                </button>
              ))}
            </div>
          )}

          <textarea
            value={intentText}
            onChange={(e) => setIntentText(e.target.value)}
            rows={3}
            placeholder="For example: two people, Saturday afternoon, under $150"
            className="mt-4 w-full resize-none rounded-lg border border-zinc-300 bg-white px-3.5 py-3 text-[14px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-zinc-900"
          />
          <button type="button" onClick={submitIntent} disabled={!intentText.trim()}
            className="mt-3 h-11 w-full rounded-md px-5 text-[14px] font-medium text-white disabled:bg-zinc-200 disabled:text-zinc-400 sm:w-auto"
            style={intentText.trim() ? { backgroundColor: accent } : undefined}>
            Continue
          </button>

          {flow?.samplePrompts?.length ? (
            <div className="mt-6 border-t border-zinc-100 pt-4">
              <p className="text-[11.5px] text-zinc-400">Not sure how to start?</p>
              <div className="mt-2 flex flex-col gap-1.5">
                {flow.samplePrompts.slice(0, 3).map((p) => (
                  <button key={p} type="button" onClick={() => setIntentText(p)}
                    className="text-left text-[13px] text-zinc-600 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-900">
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
          <h2 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
            A couple of details
          </h2>
          <p className="mt-1.5 text-[13.5px] text-zinc-500">
            We picked up what we could from your request.
          </p>

          {parsedKeys.length > 0 && (
            <ul className="mt-4 space-y-1">
              {parsedKeys.map((k) => {
                const v = flow.variables.find((x) => x.key === k);
                if (!v) return null;
                return (
                  <li key={k} className="flex items-baseline justify-between gap-3 border-b border-zinc-100 py-1.5 text-[13px]">
                    <span className="text-zinc-500">{v.label}</span>
                    <span className="font-medium text-zinc-900">{formatVar(v, vars[k])}</span>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-5 space-y-4">
            {missing.map((v) => (
              <label key={v.key} className="block">
                <span className="mb-1.5 block text-[13.5px] font-medium text-zinc-900">{v.question}</span>
                {v.type === 'select' ? (
                  <select
                    value={String(vars[v.key] ?? '')}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.target.value })}
                    className="h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-[14px] outline-none focus:border-zinc-900">
                    <option value="">Select…</option>
                    {(v.options ?? []).map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : v.type === 'boolean' ? (
                  <select
                    value={String(vars[v.key] ?? 'false')}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.target.value === 'true' })}
                    className="h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-[14px] outline-none focus:border-zinc-900">
                    <option value="false">No</option>
                    <option value="true">Yes</option>
                  </select>
                ) : (
                  <input
                    type="number" min={v.min} max={v.max}
                    value={String(vars[v.key] ?? '')}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.target.value === '' ? '' : Number(e.target.value) })}
                    className="h-11 w-full rounded-md border border-zinc-300 bg-white px-3 text-[14px] outline-none focus:border-zinc-900"
                  />
                )}
              </label>
            ))}
          </div>

          {formError && <p className="mt-3 text-[13px] text-red-600">{formError}</p>}
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={submitClarify}
              className="h-11 rounded-md px-5 text-[14px] font-medium text-white" style={{ backgroundColor: accent }}>
              See what we can offer
            </button>
            <button type="button" onClick={() => revise('intent')}
              className="h-11 rounded-md border border-zinc-200 bg-white px-4 text-[14px] font-medium text-zinc-700 hover:border-zinc-300">
              Back
            </button>
          </div>
        </div>
      )}

      {/* ── resolved offer ── */}
      {stage === 'offer' && flow && offer && auth && (
        <div className="mx-auto max-w-2xl">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
            {auth.authorised ? 'Here is what we can offer' : 'We need the merchant to confirm this'}
          </h2>

          {/* what we understood */}
          <div className="mt-4 rounded-lg border border-zinc-200 bg-white">
            <p className="border-b border-zinc-100 px-4 py-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Your request
            </p>
            <ul className="divide-y divide-zinc-100">
              {flow.variables
                .filter((v) => vars[v.key] !== undefined && vars[v.key] !== '')
                .map((v) => (
                  <li key={v.key} className="flex items-baseline justify-between gap-3 px-4 py-2 text-[13px]">
                    <span className="text-zinc-500">{v.label}</span>
                    <span className="font-medium text-zinc-900">{formatVar(v, vars[v.key])}</span>
                  </li>
                ))}
            </ul>
          </div>

          {/* the offer itself */}
          <div className="mt-4 rounded-lg border border-zinc-200 bg-white">
            <div className="divide-y divide-zinc-100">
              {offer.lines.map((l) => (
                <div key={l.slotKey} className="flex items-baseline justify-between gap-4 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block text-[14px] text-zinc-900">{l.name}</span>
                    <span className="block text-[12px] text-zinc-400">{l.slotLabel}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    {l.toConfirm ? (
                      <span className="text-[12.5px] font-medium text-amber-700">Not confirmed</span>
                    ) : (
                      <>
                        <span className="block text-[14px] tabular-nums text-zinc-900">
                          {fmtMoney(l.amount, offer.currency)}
                        </span>
                        <span className="block text-[11.5px] text-zinc-400">{l.calcNote}</span>
                      </>
                    )}
                  </span>
                </div>
              ))}
              {offer.unfilled.map((u) => (
                <div key={u.slotLabel} className="flex items-baseline justify-between gap-4 px-4 py-3">
                  <span className="text-[14px] text-zinc-500">{u.slotLabel}</span>
                  <span className="text-[12.5px] font-medium text-amber-700">
                    {u.required ? 'No match' : 'Not included'}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-baseline justify-between gap-4 border-t border-zinc-200 px-4 py-3">
              <span className="text-[14px] font-medium text-zinc-900">Total</span>
              {auth.authorised ? (
                <span className="text-[16px] font-semibold tabular-nums text-zinc-950">
                  {fmtMoney(offer.total, offer.currency)}
                </span>
              ) : (
                <span className="text-[12.5px] font-medium text-amber-700">Unavailable</span>
              )}
            </div>
          </div>

          {offer.budget && (
            <p className="mt-2 text-[12.5px] text-zinc-500">
              {offer.budget.within
                ? `Within your ${fmtMoney(offer.budget.limit, offer.currency)} limit.`
                : `${fmtMoney(offer.budget.diff, offer.currency)} over your ${fmtMoney(offer.budget.limit, offer.currency)} limit.`}
            </p>
          )}

          {/* blocked: nothing invented, nothing purchasable */}
          {!auth.authorised && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
              <p className="text-[13px] font-medium text-amber-900">
                {merchant.name} has not confirmed everything needed to price this.
              </p>
              <ul className="mt-1.5 space-y-1 text-[12.5px] text-amber-800">
                {auth.blockers.map((b) => <li key={b}>· {b}</li>)}
              </ul>
              <p className="mt-2 text-[12px] text-amber-700">
                We will not quote a price the merchant has not approved.
              </p>
            </div>
          )}

          {/* authorised: minted E-SKU */}
          {auth.authorised && esku && status === 'active' && (
            <>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2.5">
                <span className="text-[12.5px] text-zinc-600">
                  Price held for you · <code className="text-[12px] text-zinc-900">{esku.id}</code>
                </span>
                <span className="text-[12.5px] tabular-nums text-zinc-500">
                  {Math.floor(remaining / 60000)}:{String(Math.floor((remaining % 60000) / 1000)).padStart(2, '0')} left
                </span>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={accept}
                  className="h-11 rounded-md px-5 text-[14px] font-medium text-white" style={{ backgroundColor: accent }}>
                  Accept and continue to checkout
                </button>
                <button type="button" onClick={() => revise('intent')}
                  className="h-11 rounded-md border border-zinc-200 bg-white px-4 text-[14px] font-medium text-zinc-700 hover:border-zinc-300">
                  Change my request
                </button>
              </div>
            </>
          )}

          {auth.authorised && status === 'expired' && (
            <div className="mt-4 rounded-lg border border-zinc-200 bg-white px-4 py-3">
              <p className="text-[13px] text-zinc-700">This price has expired.</p>
              <button type="button" onClick={() => { mintedFor.current = null; setEsku(null); setNow(Date.now()); }}
                className="mt-2 h-10 rounded-md px-4 text-[13.5px] font-medium text-white" style={{ backgroundColor: accent }}>
                Get an updated price
              </button>
            </div>
          )}

          {!auth.authorised && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => revise('intent')}
                className="h-11 rounded-md border border-zinc-200 bg-white px-4 text-[14px] font-medium text-zinc-700 hover:border-zinc-300">
                Change my request
              </button>
            </div>
          )}

          {offer.policies.length > 0 && (
            <div className="mt-6 border-t border-zinc-100 pt-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Good to know</p>
              <ul className="mt-2 space-y-1.5">
                {offer.policies.map((p) => (
                  <li key={p.name} className="text-[12.5px] leading-relaxed text-zinc-600">
                    <span className="font-medium text-zinc-800">{p.name}.</span> {p.summary}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {offer.assumptions.length > 0 && (
            <ul className="mt-3 space-y-1">
              {offer.assumptions.map((a) => (
                <li key={a} className="text-[11.5px] leading-relaxed text-zinc-400">{a}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ── handoff + trace receipt ── */}
      {stage === 'receipt' && esku && (
        <div className="mx-auto max-w-2xl">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
            You&apos;re ready to check out with {merchant.name}
          </h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-zinc-500">
            Your offer is locked in and has been handed to {merchant.name} to complete. Payment is
            taken by {merchant.name}, not here.
          </p>

          <div className="mt-5 rounded-lg border border-zinc-200 bg-white">
            <div className="flex items-baseline justify-between gap-4 border-b border-zinc-100 px-4 py-3">
              <span className="text-[13px] text-zinc-500">Total</span>
              <span className="text-[16px] font-semibold tabular-nums text-zinc-950">
                {fmtMoney(esku.price, esku.currency)}
              </span>
            </div>
            <div className="divide-y divide-zinc-100">
              {esku.components.map((c) => (
                <div key={c.slot} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-[13.5px] text-zinc-900">{c.name}</span>
                    <span className="block text-[11.5px] text-zinc-400">{c.basis}</span>
                  </span>
                  <span className="shrink-0 text-[13.5px] tabular-nums text-zinc-700">
                    {fmtMoney(c.amount, esku.currency)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {esku.checkout.url && (
            <a href={normaliseUrl(esku.checkout.url)} target="_blank" rel="noreferrer"
              className="mt-4 inline-flex h-11 items-center rounded-md px-5 text-[14px] font-medium text-white"
              style={{ backgroundColor: accent }}>
              Continue to {merchant.name}
            </a>
          )}

          {/* commerce trace */}
          <div className="mt-6 rounded-lg border border-zinc-200 bg-zinc-50/60">
            <p className="border-b border-zinc-200 px-4 py-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Your receipt
            </p>
            <dl className="divide-y divide-zinc-100">
              {[
                ['Offer', esku.id],
                ['Checkout reference', esku.checkout.reference],
                ['Trace', esku.trace_id],
                ['Session', sessionId],
                ['Status', effectiveStatus(esku, now)],
                ['Issued', new Date(esku.created_at).toLocaleString()],
                ['Price valid until', new Date(esku.expires_at).toLocaleString()],
                ['Terms version', `${merchant.name} v${esku.contract_version}`],
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-4 px-4 py-2">
                  <dt className="text-[12.5px] text-zinc-500">{k}</dt>
                  <dd className="text-[12px] tabular-nums text-zinc-800">{v}</dd>
                </div>
              ))}
            </dl>
          </div>

          <button type="button" onClick={startOver}
            className="mt-4 h-10 rounded-md border border-zinc-200 bg-white px-4 text-[13.5px] font-medium text-zinc-700 hover:border-zinc-300">
            Start another request
          </button>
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

function normaliseUrl(u: string): string {
  return u.includes('://') ? u : `https://${u}`;
}

function Shell({
  merchant, accent, children,
}: {
  merchant: CommerceContract['merchant'];
  accent: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-[#FAFAFA] text-zinc-950 antialiased">
      <div style={{ backgroundColor: accent }} className="h-1 w-full" />
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-4">
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-zinc-950">{merchant.name}</span>
          {merchant.location && <span className="text-[12.5px] text-zinc-500">{merchant.location}</span>}
        </div>
      </header>

      {merchant.tagline && (
        <p className="mx-auto max-w-3xl px-5 pt-6 text-[13.5px] text-zinc-500">{merchant.tagline}</p>
      )}

      <div className="mx-auto max-w-3xl px-5 py-8">{children}</div>

      <footer className="border-t border-zinc-200">
        <div className="mx-auto max-w-3xl px-5 py-5 text-[11.5px] leading-relaxed text-zinc-400">
          {merchant.disclaimer}
        </div>
      </footer>
    </main>
  );
}
