'use client';

/* ------------------------------------------------------------------ */
/*  Generic pilot runtime — the agent-first buying experience.         */
/*                                                                     */
/*  Everything rendered here comes from the merchant's commerce        */
/*  contract: theme, flows, variables, parse rules, slots, pricing,    */
/*  compatibility rules, policies, prompts, and handoff copy.          */
/*  No merchant-specific logic. Deterministic — no LLM calls.          */
/*  Demo only: no real payment, inventory, or booking.                 */
/* ------------------------------------------------------------------ */

import { useMemo, useState } from 'react';
import type { Quote } from '../../../packages/opencommerce-core/src/index';
import type { CommerceContract, FlowVariable, PilotFlow } from '../_lib/types';
import { fmtMoney, hexId } from '../_lib/types';
import {
  missingRequired, parseIntent, resolveOffer,
  type ResolvedOffer, type VarMap,
} from '../_lib/resolver';
import { createCoreQuote } from '../_lib/core-api-client';

type Stage = 'intent' | 'vars' | 'offer' | 'booked';
type Ev = { t: string; name: string; detail: string };

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

function now(): string {
  return new Date().toLocaleTimeString([], { hour12: false });
}

function formatCoreMoney(amountMinor: number, currency: string): string {
  const amount = BigInt(amountMinor);
  const zero = BigInt(0);
  const base = BigInt(100);
  const negative = amount < zero;
  const absolute = negative ? -amount : amount;
  const whole = absolute / base;
  const fraction = String(absolute % base).padStart(2, '0');
  return `${currency} ${negative ? '-' : ''}${whole}.${fraction}`;
}

const INPUT =
  'w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-[14px] text-zinc-900 outline-none focus:border-zinc-400';

export default function PilotRuntime({
  contract, channel,
}: {
  contract: CommerceContract;
  channel: 'published' | 'draft';
}) {
  const merchant = contract.merchant;
  const flows = merchant.flows ?? [];
  const accent = merchant.theme?.accent ?? '#18181b';

  const [sessionId, setSessionId] = useState(() => `${merchant.namespaces.sessions}_${hexId(6)}`);
  const [flowKey, setFlowKey] = useState(flows[0]?.key ?? '');
  const [stage, setStage] = useState<Stage>('intent');
  const [intentText, setIntentText] = useState('');
  const [vars, setVars] = useState<VarMap>({});
  const [parsedKeys, setParsedKeys] = useState<string[]>([]);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [approved, setApproved] = useState(false);
  const [bookingRef, setBookingRef] = useState<string | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [coreQuote, setCoreQuote] = useState<Quote | null>(null);
  const [coreLoading, setCoreLoading] = useState(false);

  const flow: PilotFlow | undefined = flows.find((f) => f.key === flowKey);

  const offer: ResolvedOffer | null = useMemo(() => {
    if (channel !== 'draft' || !flow || (stage !== 'offer' && stage !== 'booked')) return null;
    return resolveOffer(contract, flow, vars, intentText, overrides);
  }, [channel, contract, flow, vars, intentText, overrides, stage]);

  function push(name: string, detail: string) {
    setEvents((prev) => [...prev, { t: now(), name, detail }]);
  }

  function resetSession(nextFlowKey?: string) {
    setSessionId(`${merchant.namespaces.sessions}_${hexId(6)}`);
    if (nextFlowKey) setFlowKey(nextFlowKey);
    setStage('intent');
    setIntentText('');
    setVars({});
    setParsedKeys([]);
    setOverrides({});
    setApproved(false);
    setBookingRef(null);
    setEvents([]);
    setFormError(null);
    setCoreQuote(null);
    setCoreLoading(false);
  }

  /* ── transitions ── */

  function startFromIntent() {
    if (!flow || !intentText.trim()) return;
    push('INTENT_CAPTURED', `"${intentText.trim().slice(0, 110)}"`);
    const extracted = parseIntent(flow, intentText);
    setVars(extracted);
    setParsedKeys(Object.keys(extracted).filter((k) => {
      const def = flow.variables.find((v) => v.key === k)?.default;
      return extracted[k] !== def || def === undefined;
    }));
    const missing = missingRequired(flow, extracted);
    push(
      'VARIABLES_REQUESTED',
      missing.length
        ? `missing: ${missing.map((m) => m.key).join(', ')}`
        : 'all required variables extracted — asking buyer to confirm'
    );
    setStage('vars');
  }

  async function createReviewQuote(nextVars: VarMap, eventName: string, detail: string) {
    if (!flow || coreLoading) return;
    setCoreLoading(true);
    setFormError(null);
    try {
      const rawInputs = Object.fromEntries(
        Object.entries(nextVars).filter(([, value]) => value !== undefined && value !== ''),
      );
      const result = await createCoreQuote(
        contract.merchantSlug,
        rawInputs,
        { idempotencyKey: `create:${crypto.randomUUID()}` },
      );
      for (const event of result.events) {
        push(event.type.toUpperCase(), event.event_id);
      }
      if (result.status === 'missing_inputs') {
        setFormError(`Please answer: ${result.missing.map((input) => input.label).join(', ')}`);
        return;
      }
      if (result.status === 'unresolvable') {
        setFormError(result.reasons.map((reason) => reason.detail).join(' '));
        return;
      }
      setCoreQuote(result.quote);
      setStage('offer');
      push(
        eventName,
        `${detail} · ${result.quote.line_items.length} line(s) · ${formatCoreMoney(result.quote.total.amount_minor, result.quote.total.currency)}`,
      );
    } catch (error) {
      setCoreQuote(null);
      setFormError(error instanceof Error ? error.message : 'Core Quote creation failed closed.');
    } finally {
      setCoreLoading(false);
    }
  }

  async function confirmVariables() {
    if (!flow) return;
    const missing = missingRequired(flow, vars);
    if (missing.length) {
      setFormError(`Please answer: ${missing.map((m) => m.label).join(', ')}`);
      return;
    }
    setFormError(null);
    push(
      'VARIABLES_CONFIRMED',
      flow.variables
        .filter((v) => vars[v.key] !== undefined && vars[v.key] !== '')
        .map((v) => `${v.key}=${vars[v.key]}`)
        .join(' · ')
    );
    if (channel === 'published') {
      await createReviewQuote(vars, 'CORE_QUOTE_CREATED', 'awaiting merchant review');
      return;
    }
    const o = resolveOffer(contract, flow, vars, intentText, overrides);
    push('OFFER_RESOLVED', `${o.lines.length} inclusion(s) · total ${fmtMoney(o.total, o.currency)}`);
    setStage('offer');
  }

  function revise(nextVars: VarMap, nextOverrides: Record<string, string>, what: string) {
    if (!flow) return;
    setVars(nextVars);
    setOverrides(nextOverrides);
    setApproved(false);
    const o = resolveOffer(contract, flow, nextVars, intentText, nextOverrides);
    push('OFFER_REVISED', `${what} · new total ${fmtMoney(o.total, o.currency)}`);
  }

  function approve() {
    if (!offer) return;
    setApproved(true);
    push('BUYER_APPROVED', `approved total ${fmtMoney(offer.total, offer.currency)}`);
  }

  function requestBooking() {
    if (!flow || !offer) return;
    const ref = `bkg_${hexId(6)}`;
    setBookingRef(ref);
    push('BOOKING_REQUESTED', `${ref} · ${flow.handoff.label} (simulated)`);
    setStage('booked');
  }

  /* ── no flows configured ── */

  if (flows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-300 bg-white p-6 text-center text-[13px] text-zinc-500">
        This merchant has no agent flows configured yet. Browse the catalog below.
      </div>
    );
  }

  /* ── variable input renderer (schema-driven) ── */

  function VariableField({ v }: { v: FlowVariable }) {
    const val = vars[v.key];
    const fromIntent = parsedKeys.includes(v.key);
    return (
      <label className="block">
        <span className="mb-1 flex flex-wrap items-center gap-2 text-[13px] font-medium text-zinc-800">
          {v.question}
          {v.required && <span className="text-[11px] font-normal text-zinc-400">required</span>}
          {fromIntent && (
            <span className="rounded px-1.5 py-0.5 text-[10px] font-medium text-white" style={{ backgroundColor: accent }}>
              from intent
            </span>
          )}
        </span>
        {v.type === 'boolean' ? (
          <button
            type="button"
            onClick={() => setVars({ ...vars, [v.key]: !(val === true) })}
            className={cls(
              'h-10 w-full rounded-md border px-3 text-left text-[14px] transition-colors',
              val === true ? 'border-transparent font-medium text-white' : 'border-zinc-200 bg-white text-zinc-500'
            )}
            style={val === true ? { backgroundColor: accent } : undefined}
          >
            {val === true ? `Yes — include ${v.label.toLowerCase()}` : `No ${v.label.toLowerCase()}`}
          </button>
        ) : v.type === 'select' ? (
          <select className={INPUT} value={String(val ?? '')}
            onChange={(e) => setVars({ ...vars, [v.key]: e.target.value })}>
            <option value="">No preference</option>
            {(v.options ?? []).map((o) => <option key={o}>{o}</option>)}
          </select>
        ) : (
          <input className={INPUT} type="number" min={v.min} max={v.max}
            value={val === undefined ? '' : String(val)}
            onChange={(e) => {
              const raw = e.target.value;
              setVars({ ...vars, [v.key]: raw === '' ? '' : Number(raw) });
            }} />
        )}
      </label>
    );
  }

  /* ================================================================ */

  return (
    <div className="mx-auto max-w-2xl">
      {/* runtime header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} />
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-zinc-950">Agent pilot</span>
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-500">
            unofficial demo
          </span>
        </span>
        <span className="font-mono text-[10.5px] text-zinc-400">
          contract v{contract.version} · {channel}
        </span>
      </div>

      {/* flow picker */}
      {flows.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {flows.map((f) => {
            const active = f.key === flowKey;
            return (
              <button key={f.key} type="button"
                onClick={() => { if (!active) resetSession(f.key); }}
                className={cls(
                  'rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors',
                  active ? 'border-transparent text-white' : 'border-zinc-200 bg-white text-zinc-600'
                )}
                style={active ? { backgroundColor: accent } : undefined}>
                {f.label}
              </button>
            );
          })}
        </div>
      )}

      {/* ── stage: intent ── */}
      {flow && stage === 'intent' && (
        <div className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
          <p className="text-[13px] leading-relaxed text-zinc-500">{flow.description}</p>
          <textarea
            className="mt-3 min-h-[84px] w-full rounded-md border border-zinc-200 bg-white px-3 py-2.5 text-[14px] text-zinc-900 outline-none focus:border-zinc-400"
            placeholder="Describe what you want…"
            value={intentText}
            onChange={(e) => setIntentText(e.target.value)}
          />
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {flow.samplePrompts.map((p) => (
              <button key={p} type="button" onClick={() => setIntentText(p)}
                className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-left text-[11.5px] text-zinc-600 hover:border-zinc-300">
                {p}
              </button>
            ))}
          </div>
          <button type="button" onClick={startFromIntent} disabled={!intentText.trim()}
            className="mt-4 h-11 w-full rounded-md text-[14px] font-semibold text-white disabled:opacity-40 sm:w-auto sm:px-6"
            style={{ backgroundColor: accent }}>
            Send to agent
          </button>
        </div>
      )}

      {/* ── stage: variables ── */}
      {flow && stage === 'vars' && (
        <div className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
          <h3 className="text-[15px] font-semibold text-zinc-950">A few details</h3>
          <p className="mt-1 text-[12.5px] text-zinc-500">
            The agent extracted what it could from your request — confirm or complete the rest.
          </p>
          <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
            {flow.variables.map((v) => <VariableField key={v.key} v={v} />)}
          </div>
          {formError && <p className="mt-3 text-[12.5px] text-red-600">{formError}</p>}
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={confirmVariables} disabled={coreLoading}
              className="h-11 rounded-md px-6 text-[14px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              style={{ backgroundColor: accent }}>
              {coreLoading ? 'Creating review quote…' : channel === 'published' ? 'Create review quote' : 'Confirm & resolve offer'}
            </button>
            <button type="button" onClick={() => setStage('intent')}
              className="h-11 rounded-md border border-zinc-200 bg-white px-6 text-[14px] font-medium text-zinc-700">
              Back
            </button>
          </div>
        </div>
      )}

      {/* ── published path: Core review Quote only ── */}
      {channel === 'published' && flow && coreQuote && stage === 'offer' && (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50/60 px-4 py-2.5">
              <span className="text-[13px] font-semibold text-zinc-950">Core review quote</span>
              <span className="rounded bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800">
                Awaiting merchant review
              </span>
            </div>
            <div className="divide-y divide-zinc-100">
              {coreQuote.line_items.map((line) => (
                <div key={line.line_id} className="flex items-baseline justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
                      {line.offering_type}
                    </span>
                    <p className="text-[14px] font-semibold text-zinc-950">{line.name}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                      {line.quantity_inputs.length > 0
                        ? `quantity: ${line.quantity_inputs.join(' × ')}`
                        : line.unit_note ?? 'fixed amount'}
                    </p>
                  </div>
                  <p className="shrink-0 text-[14px] font-semibold tabular-nums text-zinc-950">
                    {formatCoreMoney(line.amount.amount_minor, line.amount.currency)}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50/60 px-4 py-3">
              <span className="text-[14px] font-semibold text-zinc-950">Total</span>
              <span className="text-[18px] font-bold tabular-nums" style={{ color: accent }}>
                {formatCoreMoney(coreQuote.total.amount_minor, coreQuote.total.currency)}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p className="text-[13px] font-semibold text-amber-900">Awaiting merchant review</p>
            <p className="mt-1 text-[12px] leading-relaxed text-amber-800">
              This Quote is non-binding and has not been issued. No payment, booking or E-SKU was created.
            </p>
            <p className="mt-2 font-mono text-[10.5px] text-amber-700">
              status: {coreQuote.status} · quote: {coreQuote.quote_id}
            </p>
          </div>

          <details className="rounded-lg border border-zinc-200 bg-white">
            <summary className="cursor-pointer px-4 py-3 text-[13px] font-medium text-zinc-700">
              Revise details ({flow.variables.map((v) => v.label.toLowerCase()).join(', ')})
            </summary>
            <div className="border-t border-zinc-100 p-4">
              <div className="grid gap-3.5 sm:grid-cols-2">
                {flow.variables.map((v) => <VariableField key={v.key} v={v} />)}
              </div>
              {formError && <p className="mt-3 text-[12.5px] text-red-600">{formError}</p>}
              <button
                type="button"
                disabled={coreLoading}
                onClick={() => createReviewQuote(vars, 'CORE_QUOTE_REVISED', 'updated details')}
                className="mt-4 h-10 rounded-md border border-zinc-200 bg-white px-5 text-[13px] font-medium text-zinc-700 hover:border-zinc-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {coreLoading ? 'Creating review quote…' : 'Create revised review quote'}
              </button>
            </div>
          </details>
        </div>
      )}

      {/* ── draft path: legacy offer / booked ── */}
      {channel === 'draft' && flow && offer && (stage === 'offer' || stage === 'booked') && (
        <div className="space-y-4">
          {/* resolved offer */}
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50/60 px-4 py-2.5">
              <span className="text-[13px] font-semibold text-zinc-950">Resolved offer</span>
              {offer.budget && (
                <span className={cls(
                  'rounded px-2 py-0.5 font-mono text-[11px] font-medium',
                  offer.budget.within ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                )}>
                  {offer.budget.within
                    ? `${fmtMoney(offer.budget.diff, offer.currency)} under budget`
                    : `${fmtMoney(offer.budget.diff, offer.currency)} over budget`}
                </span>
              )}
            </div>

            <div className="divide-y divide-zinc-100">
              {offer.lines.map((l) => (
                <div key={l.slotKey} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">{l.slotLabel}</span>
                      <p className="text-[14px] font-semibold text-zinc-950">{l.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-500">{l.calcNote}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[14px] font-semibold tabular-nums text-zinc-950">
                        {fmtMoney(l.amount, offer.currency)}
                      </p>
                      {l.toConfirm && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                          to confirm
                        </span>
                      )}
                    </div>
                  </div>
                  {stage === 'offer' && (l.alternatives.length > 0 || l.optional) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {l.alternatives.length > 0 && (
                        <select
                          className="h-8 rounded-md border border-zinc-200 bg-white px-2 text-[12px] text-zinc-600"
                          value={l.offeringId}
                          onChange={(e) => revise(vars, { ...overrides, [l.slotKey]: e.target.value }, `swapped ${l.slotLabel.toLowerCase()}`)}
                        >
                          <option value={l.offeringId}>{l.name}</option>
                          {l.alternatives.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} — {fmtMoney(a.amount, offer.currency)}
                            </option>
                          ))}
                        </select>
                      )}
                      {l.optional && (() => {
                        const slot = flow.slots.find((s) => s.key === l.slotKey);
                        return slot?.enabledBy ? (
                          <button type="button"
                            onClick={() => revise({ ...vars, [slot.enabledBy!]: false }, overrides, `removed ${l.slotLabel.toLowerCase()}`)}
                            className="h-8 rounded-md border border-zinc-200 bg-white px-2.5 text-[12px] text-zinc-500 hover:border-zinc-300">
                            Remove
                          </button>
                        ) : null;
                      })()}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* add back removed optional slots */}
            {stage === 'offer' && (
              <>
                {flow.slots.filter((s) => s.enabledBy && vars[s.enabledBy] !== true).length > 0 && (
                  <div className="flex flex-wrap gap-2 border-t border-zinc-100 px-4 py-2.5">
                    {flow.slots
                      .filter((s) => s.enabledBy && vars[s.enabledBy] !== true)
                      .map((s) => (
                        <button key={s.key} type="button"
                          onClick={() => revise({ ...vars, [s.enabledBy!]: true }, overrides, `added ${s.label.toLowerCase()}`)}
                          className="rounded-full border border-dashed border-zinc-300 bg-white px-3 py-1 text-[12px] text-zinc-500 hover:border-zinc-400">
                          + Add {s.label.toLowerCase()}
                        </button>
                      ))}
                  </div>
                )}
              </>
            )}

            {offer.unfilled.length > 0 && (
              <div className="border-t border-zinc-100 px-4 py-2.5">
                {offer.unfilled.map((u) => (
                  <p key={u.slotLabel} className="text-[12px] text-red-600">
                    {u.required ? 'Required' : 'Optional'} “{u.slotLabel}” could not be filled with the current inputs.
                  </p>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50/60 px-4 py-3">
              <span className="text-[14px] font-semibold text-zinc-950">Total</span>
              <span className="text-[18px] font-bold tabular-nums" style={{ color: accent }}>
                {fmtMoney(offer.total, offer.currency)}
              </span>
            </div>
          </div>

          {/* assumptions + policies */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-zinc-200 bg-white p-4">
              <h4 className="text-[12px] font-semibold uppercase tracking-wide text-zinc-400">Assumptions</h4>
              <ul className="mt-2 space-y-1.5">
                {offer.assumptions.length === 0 && <li className="text-[12.5px] text-zinc-400">None.</li>}
                {offer.assumptions.map((a) => (
                  <li key={a} className="flex gap-2 text-[12.5px] leading-relaxed text-zinc-600">
                    <span className="text-zinc-300">•</span>{a}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-zinc-200 bg-white p-4">
              <h4 className="text-[12px] font-semibold uppercase tracking-wide text-zinc-400">Policies that apply</h4>
              <ul className="mt-2 space-y-2">
                {offer.policies.length === 0 && <li className="text-[12.5px] text-zinc-400">None attached.</li>}
                {offer.policies.map((p) => (
                  <li key={p.name} className="text-[12.5px] leading-relaxed text-zinc-600">
                    <span className="font-medium text-zinc-900">{p.name}:</span> {p.summary}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* revise variables */}
          {stage === 'offer' && (
            <details className="rounded-lg border border-zinc-200 bg-white">
              <summary className="cursor-pointer px-4 py-3 text-[13px] font-medium text-zinc-700">
                Revise details ({flow.variables.filter((v) => v.type !== 'boolean').map((v) => v.label.toLowerCase()).join(', ')})
              </summary>
              <div className="border-t border-zinc-100 p-4">
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {flow.variables.filter((v) => v.type !== 'boolean').map((v) => <VariableField key={v.key} v={v} />)}
                </div>
                <button type="button"
                  onClick={() => revise(vars, overrides, 'updated details')}
                  className="mt-4 h-10 rounded-md border border-zinc-200 bg-white px-5 text-[13px] font-medium text-zinc-700 hover:border-zinc-300">
                  Update offer
                </button>
              </div>
            </details>
          )}

          {/* approval + booking */}
          {stage === 'offer' && (
            <div className="rounded-lg border border-zinc-200 bg-white p-4">
              {!approved ? (
                <button type="button" onClick={approve}
                  className="h-11 w-full rounded-md text-[14px] font-semibold text-white"
                  style={{ backgroundColor: accent }}>
                  Approve this offer
                </button>
              ) : (
                <div>
                  <p className="text-[13px] font-medium text-zinc-950">{flow.handoff.label}</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-zinc-500">{flow.handoff.note}</p>
                  <button type="button" onClick={requestBooking}
                    className="mt-3 h-11 w-full rounded-md text-[14px] font-semibold text-white"
                    style={{ backgroundColor: accent }}>
                    Send booking request (simulated)
                  </button>
                </div>
              )}
            </div>
          )}

          {/* booked */}
          {stage === 'booked' && bookingRef && (
            <div className="rounded-lg border border-zinc-200 bg-white p-4 text-center">
              <span className="rounded bg-emerald-50 px-2 py-1 font-mono text-[11px] font-medium text-emerald-700">
                booking requested · {bookingRef}
              </span>
              <p className="mx-auto mt-3 max-w-sm text-[13px] leading-relaxed text-zinc-500">
                Your request was recorded and would now go to {merchant.name} for confirmation.
                Simulated — no payment, inventory hold, or real booking.
              </p>
              <button type="button" onClick={() => resetSession()}
                className="mt-4 h-10 rounded-md border border-zinc-200 bg-white px-5 text-[13px] font-medium text-zinc-700 hover:border-zinc-300">
                Start a new session
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── session trace ── */}
      {events.length > 0 && (
        <details className="mt-5 overflow-hidden rounded-lg border border-zinc-200 bg-white" open={stage === 'booked'}>
          <summary className="cursor-pointer px-4 py-2.5 font-mono text-[11px] font-medium text-zinc-500">
            Session trace · {sessionId} · {events.length} events
          </summary>
          <div className="max-h-56 overflow-y-auto border-t border-zinc-100">
            {events.map((e, i) => (
              <div key={i} className="grid grid-cols-[58px_1fr] gap-x-3 border-b border-zinc-50 px-4 py-2 last:border-b-0">
                <span className="pt-px font-mono text-[10px] text-zinc-400">{e.t}</span>
                <div className="min-w-0">
                  <code className="font-mono text-[11px] font-semibold text-zinc-900">{e.name}</code>
                  <p className="truncate font-mono text-[11px] text-zinc-500">{e.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      <p className="mt-4 text-[11px] leading-relaxed text-zinc-400">{merchant.disclaimer}</p>
    </div>
  );
}
