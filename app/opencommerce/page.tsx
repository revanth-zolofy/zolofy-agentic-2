'use client';

/* ------------------------------------------------------------------ */
/*  OpenCommerce console — the session-of-record and trace ledger     */
/*  for agentic commerce.                                             */
/*                                                                    */
/*  Demo state machine runs entirely client-side. No real order,     */
/*  payment, or dispatch. Swiggy MCP appears as an example provider   */
/*  integration only — no partnership implied. Zolofy never processes */
/*  provider payments. This is an audit ledger for sessions, not an   */
/*  immutable or regulated financial ledger.                          */
/* ------------------------------------------------------------------ */

import { useEffect, useRef, useState } from 'react';
import MerchantOnboarding from './_components/onboarding';

/* ── deterministic helpers ── */

function hexId(len = 6): string {
  let out = '';
  for (let i = 0; i < len; i++) out += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return out;
}

function fnvHex(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0').repeat(8).slice(0, 64);
}

async function sha256Hex(s: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return fnvHex(s);
  }
}

function ts(): string {
  return new Date().toLocaleTimeString([], { hour12: false });
}

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

/* ── domain ── */

const SESSION_ID = 'ocs_swg_prepay_2703';

type Tone = 'info' | 'ok' | 'warn' | 'err';
type Phase = 'idle' | 'running' | 'gated' | 'finalizing' | 'done';
type MandateStatus = '—' | 'awaiting_approval' | 'active' | 'invalidated';

type Ev = {
  name: string;
  source: string;
  detail: string;
  impact: string;
  tone: Tone;
  time: string;
};

const TONE_DOT: Record<Tone, string> = {
  info: 'bg-zinc-400',
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  err: 'bg-red-500',
};

/* ── small pieces ── */

function OpButton({
  children, onClick, disabled = false, primary = false, danger = false,
}: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean; primary?: boolean; danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cls(
        'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors',
        primary && !disabled && 'bg-zinc-950 text-white hover:bg-zinc-800',
        danger && !disabled && 'border border-red-200 bg-white text-red-700 hover:border-red-300',
        !primary && !danger && !disabled && 'border border-zinc-200 bg-white text-zinc-800 hover:border-zinc-300',
        disabled && 'cursor-default border border-zinc-200 bg-zinc-50 text-zinc-400'
      )}
    >
      {children}
    </button>
  );
}

function FieldRow({ k, v, mono = true }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[5px] text-[12px]">
      <span className="shrink-0 font-mono text-zinc-500">{k}</span>
      <span className={cls('min-w-0 truncate text-right text-zinc-900', mono && 'font-mono')}>{v}</span>
    </div>
  );
}

function SectionHead({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="mb-6">
      <p className="mb-1.5 font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-400">{kicker}</p>
      <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-zinc-950">{title}</h2>
      {sub && <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-zinc-500">{sub}</p>}
    </div>
  );
}

/* ================================================================== */
/*  Page                                                              */
/* ================================================================== */

export default function OpenCommercePage() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [events, setEvents] = useState<Ev[]>([]);
  const [cartTotal, setCartTotal] = useState(220);
  const [cartHash, setCartHash] = useState('cart_b7a91f');
  const [traceId, setTraceId] = useState<string | null>(null);
  const [traceSha, setTraceSha] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [mandateId, setMandateId] = useState<string | null>(null);
  const [idemKey, setIdemKey] = useState<string | null>(null);
  const [providerOrderId, setProviderOrderId] = useState<string | null>(null);
  const [paymentAttemptId, setPaymentAttemptId] = useState<string | null>(null);
  const [paymentAllowed, setPaymentAllowed] = useState(false);
  const [executionAllowed, setExecutionAllowed] = useState(false);
  const [mandateStatus, setMandateStatus] = useState<MandateStatus>('—');
  const [priceChanged, setPriceChanged] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const timers = useRef<number[]>([]);
  const timelineRef = useRef<HTMLDivElement>(null);

  function schedule(fn: () => void, ms: number) {
    timers.current.push(window.setTimeout(fn, ms));
  }
  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }
  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight });
  }, [events]);

  function push(e: Omit<Ev, 'time'>) {
    setEvents((prev) => [...prev, { ...e, time: ts() }]);
  }

  /* ── operations ── */

  async function runSession() {
    clearTimers();
    setEvents([]);
    setPhase('running');
    setCartTotal(220);
    setCartHash('cart_b7a91f');
    setPaymentAllowed(false);
    setExecutionAllowed(false);
    setMandateStatus('—');
    setPriceChanged(false);
    setTraceOpen(false);
    setProviderOrderId(null);
    setPaymentAttemptId(null);

    const tid = `trc_${hexId(8)}`;
    const mid = `mand_${hexId(6)}`;
    const idem = `idem_${hexId(6)}`;
    const sha = await sha256Hex(`${SESSION_ID}:220:cart_b7a91f:${tid}`);
    const exp = new Date(Date.now() + 15 * 60_000).toISOString().slice(0, 19) + 'Z';
    setIdemKey(idem);

    schedule(() => push({
      name: 'INTENT_CAPTURED', source: 'Claude Desktop',
      detail: 'groceries under ₹500, delivery tomorrow morning',
      impact: 'session created', tone: 'info',
    }), 200);
    schedule(() => push({
      name: 'PROVIDER_CART_BUILT', source: 'Swiggy MCP',
      detail: '3 items, ₹220, cart_hash=cart_b7a91f',
      impact: 'cart attached', tone: 'info',
    }), 700);
    schedule(() => {
      setTraceId(tid); setTraceSha(sha); setExpiresAt(exp);
      push({
        name: 'TRACE_CREATED', source: 'Zolofy MCP',
        detail: `trace_sha256=${sha.slice(0, 12)}… · signed`,
        impact: 'trace signed', tone: 'ok',
      });
    }, 1200);
    schedule(() => {
      setMandateId(mid);
      push({
        name: 'APPROVAL_REQUIRED', source: 'OpenCommerce',
        detail: `requires_user_confirmation=true · mandate_id=${mid}`,
        impact: 'state → approval_required', tone: 'warn',
      });
    }, 1700);
    schedule(() => {
      setMandateStatus('awaiting_approval');
      setPhase('gated');
      push({
        name: 'PAYMENT_GATED', source: 'OpenCommerce',
        detail: 'payment_allowed=false · execution_allowed=false until user approves the signed trace',
        impact: 'gate closed', tone: 'warn',
      });
    }, 2200);
  }

  function approveMandate() {
    if (phase !== 'gated') return;
    setPhase('finalizing');
    const pay = `pay_${hexId(6)}`;
    const order = `swg_demo_${hexId(4)}`;
    schedule(() => {
      setPaymentAllowed(true);
      setMandateStatus('active');
      push({
        name: 'USER_APPROVED', source: 'Buyer',
        detail: `mandate ${mandateId ?? ''} active for 15 minutes · amount ₹${cartTotal}`,
        impact: 'mandate → active', tone: 'ok',
      });
    }, 150);
    schedule(() => {
      setExecutionAllowed(true);
      setPaymentAttemptId(pay);
      push({
        name: 'PAYMENT_HANDOFF_ALLOWED', source: 'OpenCommerce',
        detail: `payment provider (UPI) may proceed on provider rails (simulated) · payment_attempt_id=${pay}`,
        impact: 'gate open', tone: 'ok',
      });
    }, 650);
    schedule(() => {
      setProviderOrderId(order);
      push({
        name: 'EXECUTION_CONFIRMED', source: 'Swiggy MCP',
        detail: `provider confirmed order placement (simulated) · provider_order_id=${order}`,
        impact: 'state → executed', tone: 'ok',
      });
    }, 1150);
    schedule(() => push({
      name: 'DUPLICATE_EXECUTION_PREVENTED', source: 'OpenCommerce',
      detail: `second execute call rejected · idempotency_key=${idemKey ?? ''}`,
      impact: 'ledger enforced', tone: 'ok',
    }), 1650);
    schedule(() => {
      setPhase('done');
      push({
        name: 'TRACE_FINALIZED', source: 'OpenCommerce',
        detail: 'replayable audit artifact ready',
        impact: 'session closed', tone: 'ok',
      });
    }, 2150);
  }

  async function simulatePriceChange() {
    if (phase !== 'gated' || priceChanged) return;
    setPriceChanged(true);

    const newHash = 'cart_4c22e8';
    const tid = `trc_${hexId(8)}`;
    const sha = await sha256Hex(`${SESSION_ID}:240:${newHash}:${tid}`);
    const exp = new Date(Date.now() + 15 * 60_000).toISOString().slice(0, 19) + 'Z';

    schedule(() => push({
      name: 'PRICE_CHANGED', source: 'Swiggy MCP',
      detail: 'cart total ₹220 → ₹240 · cart_hash mismatch',
      impact: 'trace stale', tone: 'err',
    }), 150);
    schedule(() => {
      setMandateStatus('invalidated');
      push({
        name: 'TRACE_INVALIDATED', source: 'OpenCommerce',
        detail: 'signed trace no longer matches cart · payment and execution stay gated',
        impact: 'mandate → invalidated', tone: 'err',
      });
    }, 700);
    schedule(() => {
      setCartTotal(240);
      setCartHash(newHash);
      setTraceId(tid); setTraceSha(sha); setExpiresAt(exp);
      setMandateStatus('awaiting_approval');
      push({
        name: 'REAPPROVAL_REQUIRED', source: 'OpenCommerce',
        detail: `new trace signed trace_sha256=${sha.slice(0, 12)}… · user must re-approve`,
        impact: 'state → approval_required', tone: 'warn',
      });
    }, 1300);
  }

  function reset() {
    clearTimers();
    setPhase('idle');
    setEvents([]);
    setCartTotal(220);
    setCartHash('cart_b7a91f');
    setTraceId(null); setTraceSha(null); setExpiresAt(null);
    setMandateId(null); setIdemKey(null);
    setProviderOrderId(null); setPaymentAttemptId(null);
    setPaymentAllowed(false);
    setExecutionAllowed(false);
    setMandateStatus('—');
    setPriceChanged(false);
    setTraceOpen(false);
  }

  const sessionState =
    phase === 'idle' ? 'idle'
    : phase === 'running' ? 'building'
    : phase === 'gated' ? 'approval_required'
    : phase === 'finalizing' ? 'executing'
    : 'trace_finalized';

  const traceJson = JSON.stringify(
    {
      opencommerce_session_id: SESSION_ID,
      intent: 'Groceries under ₹500',
      provider: 'swiggy-mcp (example provider integration)',
      trust: 'zolofy-mcp',
      cart: { items: 3, total_inr: cartTotal, cart_hash: cartHash },
      trace_id: traceId,
      trace_sha256: traceSha,
      expires_at: expiresAt,
      mandate: { id: mandateId, status: mandateStatus, approved_by: paymentAllowed ? 'buyer' : null, window_minutes: 15 },
      payment: { gated_until_approval: true, payment_allowed: paymentAllowed, payment_attempt_id: paymentAttemptId, rails: 'provider-side UPI (simulated)' },
      execution: { execution_allowed: executionAllowed, provider_order_id: providerOrderId, idempotency_key: idemKey },
      events: events.map((e) => ({ t: e.time, event: e.name, source: e.source })),
      note: 'Demo session. No real order, payment, or Swiggy affiliation. Audit ledger for sessions — not a regulated financial ledger.',
    },
    null, 2
  );

  async function copyTrace() {
    await navigator.clipboard?.writeText(traceJson);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  const sharedIds: [string, string | null][] = [
    ['opencommerce_session_id', phase === 'idle' ? null : SESSION_ID],
    ['trace_id', traceId],
    ['trace_sha256', traceSha ? `${traceSha.slice(0, 12)}…` : null],
    ['cart_hash', phase === 'idle' ? null : cartHash],
    ['mandate_id', mandateId],
    ['idempotency_key', idemKey],
    ['provider_order_id', providerOrderId],
    ['payment_attempt_id', paymentAttemptId],
  ];

  /* ================================================================ */

  return (
    <main className="min-h-screen scroll-smooth bg-[#FAFAFA] text-zinc-950 antialiased">
      {/* ── nav ── */}
      <nav className="sticky top-0 z-40 border-b border-zinc-200 bg-[#FAFAFA]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5" style={{ height: 52 }}>
          <div className="flex items-center gap-6">
            <a href="/" className="text-[13.5px] font-semibold tracking-[-0.01em]">
              Zolofy <span className="text-zinc-500">/ OpenCommerce</span>
            </a>
            <div className="hidden items-center gap-4 text-[12.5px] text-zinc-500 md:flex">
              <a href="#console" className="hover:text-zinc-950">Sessions</a>
              <a href="#traces" className="hover:text-zinc-950">Ledger</a>
              <a href="#mandates" className="hover:text-zinc-950">Mandates</a>
              <a href="#mcp" className="hover:text-zinc-950">MCP</a>
              <a href="#merchants" className="hover:text-zinc-950">Merchants</a>
              <a href="#demo" className="hover:text-zinc-950">Demo</a>
            </div>
          </div>
          <a
            href="#console"
            className="inline-flex h-8 items-center rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800"
          >
            Run pre-payment session
          </a>
        </div>
      </nav>

      {/* ── compact header ── */}
      <header className="mx-auto max-w-6xl px-5 pb-8 pt-10">
        <h1 className="max-w-3xl text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] sm:text-[32px]">
          OpenCommerce is the session-of-record and trace ledger for agentic commerce.
        </h1>
        <p className="mt-3 max-w-2xl text-[14.5px] leading-relaxed text-zinc-500">
          Track intent, cart state, mandates, approval, payment readiness, execution, failures,
          recovery, and traces across MCP agents and commerce backends.
        </p>
        <p className="mt-3 font-mono text-[12px] text-zinc-500">
          Invariant: no agent-triggered payment or execution without an OpenCommerce Session,
          active mandate, and traceable user-approved boundary.
        </p>
      </header>

      {/* ── console ── */}
      <section id="console" className="mx-auto max-w-6xl scroll-mt-16 px-5 pb-12">
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          {/* console header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Swiggy MCP pre-payment session</h2>
                <span className={cls(
                  'inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[11px] font-medium',
                  phase === 'done' ? 'bg-emerald-50 text-emerald-700'
                  : phase === 'gated' ? 'bg-amber-50 text-amber-700'
                  : phase === 'idle' ? 'bg-zinc-100 text-zinc-500'
                  : 'bg-zinc-100 text-zinc-600'
                )}>
                  <span className={cls('h-1.5 w-1.5 rounded-full',
                    phase === 'done' ? 'bg-emerald-500' : phase === 'gated' ? 'bg-amber-500' : 'bg-zinc-400')} />
                  {sessionState}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-zinc-500">
                Demo state machine. No real order or payment. Swiggy MCP shown as example provider — no partnership implied.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <OpButton primary onClick={runSession} disabled={phase === 'running' || phase === 'finalizing' || phase === 'gated'}>
                Run pre-payment session
              </OpButton>
              <OpButton danger onClick={simulatePriceChange} disabled={phase !== 'gated' || priceChanged}>
                Simulate price change
              </OpButton>
              <OpButton onClick={reset} disabled={phase === 'idle'}>Reset</OpButton>
            </div>
          </div>

          {/* console body */}
          <div className="grid lg:grid-cols-[190px_1fr_280px]">
            {/* left rail */}
            <aside className="border-b border-zinc-200 bg-zinc-50/60 p-3.5 lg:border-b-0 lg:border-r">
              <div className="mb-1.5 font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">Surfaces</div>
              <div className="mb-5 space-y-px">
                {(
                  [['Sessions', 1], ['Traces', traceId ? 1 : 0], ['Mandates', mandateStatus === '—' ? 0 : 1], ['Payment Gates', phase === 'idle' ? 0 : 1], ['MCP', 2]] as [string, number][]
                ).map(([label, count], i) => (
                  <div key={label} className={cls(
                    'flex items-center justify-between rounded px-2 py-1.5 text-[12.5px]',
                    i === 0 ? 'bg-white font-medium text-zinc-950 shadow-sm ring-1 ring-zinc-200' : 'text-zinc-500'
                  )}>
                    <span>{label}</span>
                    <span className="font-mono text-[11px] text-zinc-400">{count}</span>
                  </div>
                ))}
              </div>

              <div className="mb-1.5 font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">Session</div>
              <div className="rounded-md border border-zinc-200 bg-white p-2.5">
                <div className="truncate font-mono text-[11.5px] font-medium text-zinc-950">{SESSION_ID}</div>
                <div className="mt-2 space-y-1 text-[11.5px] leading-snug">
                  {(
                    [
                      ['Intent', 'Groceries under ₹500'],
                      ['Provider', 'Swiggy MCP'],
                      ['Trust', 'Zolofy MCP'],
                      ['State', sessionState],
                      ['Trace', mandateStatus === 'invalidated' ? 'invalidated' : traceSha ? 'signed' : '—'],
                    ] as [string, string][]
                  ).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <span className="shrink-0 text-zinc-400">{k}</span>
                      <span className={cls('truncate text-right', k === 'State' || k === 'Trace' ? 'font-mono text-[11px]' : '', v === 'invalidated' ? 'text-red-600' : 'text-zinc-700')}>{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            </aside>

            {/* event timeline */}
            <section className="min-w-0 border-b border-zinc-200 lg:border-b-0">
              <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-2">
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">Event timeline</span>
                <span className="font-mono text-[11px] text-zinc-400">{events.length} events</span>
              </div>
              <div ref={timelineRef} className="max-h-[420px] min-h-[320px] overflow-y-auto">
                {events.length === 0 ? (
                  <div className="flex h-[320px] items-center justify-center px-6 text-center">
                    <p className="max-w-sm text-[12.5px] leading-relaxed text-zinc-400">
                      No events. Run the pre-payment session to watch a provider cart become a
                      signed, approval-gated commerce session.
                    </p>
                  </div>
                ) : (
                  events.map((e, i) => (
                    <div key={i} className="grid grid-cols-[64px_10px_1fr] gap-x-3 border-b border-zinc-100 px-4 py-2.5 last:border-b-0">
                      <span className="pt-px font-mono text-[10.5px] text-zinc-400">{e.time}</span>
                      <span className="flex justify-center pt-[5px]">
                        <span className={cls('h-1.5 w-1.5 rounded-full', TONE_DOT[e.tone])} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <code className={cls('font-mono text-[11.5px] font-semibold',
                            e.tone === 'err' ? 'text-red-700' : e.tone === 'warn' ? 'text-amber-700' : 'text-zinc-950')}>
                            {e.name}
                          </code>
                          <span className="text-[11px] text-zinc-400">{e.source}</span>
                          <span className="ml-auto hidden font-mono text-[10.5px] text-zinc-400 sm:inline">{e.impact}</span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11.5px] text-zinc-500">{e.detail}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* approval boundary inspector */}
            <aside className="bg-zinc-50/60 p-3.5 lg:border-l lg:border-zinc-200">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">Approval Boundary</span>
                <span className={cls('h-1.5 w-1.5 rounded-full', paymentAllowed ? 'bg-emerald-500' : 'bg-amber-500')} />
              </div>
              <div className="rounded-md border border-zinc-200 bg-white px-3 py-1.5">
                <FieldRow
                  k="payment_allowed"
                  v={<span className={paymentAllowed ? 'text-emerald-600' : 'text-amber-600'}>{String(paymentAllowed)}</span>}
                />
                <FieldRow
                  k="execution_allowed"
                  v={<span className={executionAllowed ? 'text-emerald-600' : 'text-amber-600'}>{String(executionAllowed)}</span>}
                />
                <FieldRow
                  k="mandate_status"
                  v={<span className={
                    mandateStatus === 'active' ? 'text-emerald-600'
                    : mandateStatus === 'invalidated' ? 'text-red-600'
                    : mandateStatus === 'awaiting_approval' ? 'text-amber-600' : 'text-zinc-500'
                  }>{mandateStatus}</span>}
                />
                <FieldRow k="trace_id" v={traceId ?? '—'} />
                <FieldRow k="trace_sha256" v={traceSha ? `${traceSha.slice(0, 14)}…` : '—'} />
                <FieldRow k="cart_hash" v={phase === 'idle' ? '—' : cartHash} />
                <FieldRow k="expires_at" v={expiresAt ?? '—'} />
                <FieldRow k="requires_user_confirmation" v={phase === 'idle' ? '—' : 'true'} />
              </div>

              <div className="mt-3 space-y-2">
                <button
                  type="button"
                  onClick={approveMandate}
                  disabled={phase !== 'gated'}
                  className={cls(
                    'w-full rounded-md py-2 text-[12.5px] font-semibold transition-colors',
                    phase === 'gated'
                      ? 'bg-zinc-950 text-white hover:bg-zinc-800'
                      : 'cursor-default border border-zinc-200 bg-zinc-50 text-zinc-400'
                  )}
                >
                  {mandateStatus === 'active' ? 'Mandate approved ✓' : 'Approve mandate'}
                </button>
                <button
                  type="button"
                  onClick={() => setTraceOpen((o) => !o)}
                  disabled={phase !== 'done'}
                  className={cls(
                    'w-full rounded-md border py-2 text-[12.5px] font-medium transition-colors',
                    phase === 'done'
                      ? 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-300'
                      : 'cursor-default border-zinc-200 bg-zinc-50 text-zinc-400'
                  )}
                >
                  Replay trace
                </button>
              </div>

              <p className="mt-3 rounded-md border border-zinc-200 bg-white p-2.5 text-[11px] leading-relaxed text-zinc-500">
                Payment and execution stay gated until the buyer approves the signed trace. A cart
                change invalidates the trace and re-closes both gates.
              </p>
            </aside>
          </div>

          {/* shared identifiers */}
          <div className="border-t border-zinc-200">
            <div className="bg-zinc-50/60 px-4 py-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
              Shared identifiers · one set of IDs across buyer, agent, provider, and Zolofy
            </div>
            <div className="grid grid-cols-2 gap-px bg-zinc-100 sm:grid-cols-4">
              {sharedIds.map(([k, v]) => (
                <div key={k} className="bg-white px-4 py-2.5">
                  <div className="font-mono text-[10px] text-zinc-400">{k}</div>
                  <div className={cls('mt-0.5 truncate font-mono text-[11.5px]', v ? 'text-zinc-900' : 'text-zinc-300')}>
                    {v ?? '—'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* trace drawer */}
          {traceOpen && (
            <div className="border-t border-zinc-200">
              <div className="flex items-center justify-between bg-zinc-50/60 px-4 py-2">
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
                  trace_{SESSION_ID.slice(4)} · replayable audit artifact
                </span>
                <button
                  type="button"
                  onClick={copyTrace}
                  className="rounded border border-zinc-200 bg-white px-2 py-1 font-mono text-[11px] text-zinc-600 hover:border-zinc-300"
                >
                  {copied ? 'copied' : 'copy json'}
                </button>
              </div>
              <pre className="max-h-72 overflow-auto bg-zinc-950 p-4 font-mono text-[11.5px] leading-[1.7] text-zinc-200">
                {traceJson}
              </pre>
            </div>
          )}
        </div>

        {/* role split */}
        <div className="mt-6 grid gap-px overflow-hidden rounded-lg border border-zinc-200 bg-zinc-200 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['1', 'Provider MCP builds cart', 'Swiggy MCP resolves items, totals, and cart_hash on its own rails.'],
            ['2', 'Zolofy MCP signs, validates, traces, enforces', 'Signed trace binds intent, cart state, and terms; mandates are validated before anything moves.'],
            ['3', 'OpenCommerce records, reconciles, audits', 'Session state, mandate status, gates, and the full event ledger in one object.'],
            ['4', 'Payment provider handles payment', 'UPI or other rails run provider-side, only after approval. Zolofy never processes payments.'],
          ].map(([n, title, body]) => (
            <div key={n} className="bg-white p-4">
              <div className="mb-1.5 flex items-baseline gap-2">
                <span className="font-mono text-[11px] text-zinc-400">{n}</span>
                <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{title}</h3>
              </div>
              <p className="text-[12px] leading-relaxed text-zinc-500">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── session ledger ── */}
      <section id="traces" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="session ledger"
          title="Every session ends in a replayable artifact."
          sub="The trace is the record: what the agent asked for, what the provider priced, what the user approved, what executed, and what was prevented. Signed, hash-bound to the cart, inspectable after the fact. An audit ledger for agentic commerce sessions — not an immutable or regulated financial ledger."
        />
        <div className="grid items-start gap-5 lg:grid-cols-[0.9fr_1.1fr]">
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-2">
            {(
              [
                ['opencommerce_session_id', 'the session-of-record identifier'],
                ['intent', 'original buyer request, verbatim'],
                ['cart_hash', 'binds approval to exact cart state'],
                ['trace_sha256', 'integrity hash of the signed trace'],
                ['mandate_id', 'which approval authorized this session'],
                ['idempotency_key', 'blocks duplicate execution attempts'],
                ['provider_order_id · payment_attempt_id', 'reconcile with provider and payment rails'],
                ['events[]', 'ordered, timestamped state transitions'],
              ] as [string, string][]
            ).map(([k, v], i, arr) => (
              <div key={k} className={cls('flex items-baseline justify-between gap-4 py-2.5 text-[12.5px]', i < arr.length - 1 && 'border-b border-zinc-100')}>
                <code className="shrink-0 font-mono font-medium text-zinc-950">{k}</code>
                <span className="text-right text-zinc-500">{v}</span>
              </div>
            ))}
          </div>
          <pre className="overflow-auto rounded-lg border border-zinc-200 bg-zinc-950 p-4 font-mono text-[11.5px] leading-[1.7] text-zinc-200">
{`{
  "opencommerce_session_id": "ocs_swg_prepay_2703",
  "intent": "Groceries under ₹500",
  "provider": "swiggy-mcp (example provider integration)",
  "trust": "zolofy-mcp",
  "cart": { "items": 3, "total_inr": 220, "cart_hash": "cart_b7a91f" },
  "trace_id": "trc_9f2c41ab",
  "trace_sha256": "9f2c41ab8e03d67f5a1b2c4d…",
  "mandate": { "id": "mand_6f8e2c", "status": "active", "approved_by": "buyer" },
  "payment": { "payment_allowed": true, "payment_attempt_id": "pay_3d81aa" },
  "execution": { "execution_allowed": true, "provider_order_id": "swg_demo_7129",
                 "idempotency_key": "idem_6f8e" },
  "events": ["INTENT_CAPTURED", "PROVIDER_CART_BUILT", "TRACE_CREATED",
             "APPROVAL_REQUIRED", "PAYMENT_GATED", "USER_APPROVED",
             "PAYMENT_HANDOFF_ALLOWED", "EXECUTION_CONFIRMED",
             "DUPLICATE_EXECUTION_PREVENTED", "TRACE_FINALIZED"],
  "note": "Demo session. No real order, payment, or Swiggy affiliation."
}`}
          </pre>
        </div>
      </section>

      {/* ── who sees what ── */}
      <section id="visibility" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="who sees what"
          title="One session. Four views."
          sub="Every party reads the same ledger through its own surface — same IDs, different projection."
        />
        <div className="grid gap-px overflow-hidden rounded-lg border border-zinc-200 bg-zinc-200 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['User', 'trace receipt · session status', 'What was approved, for how much, and where the order stands.'],
            ['Provider', 'provider trace · debug view', 'Session, cart hash, mandate and gate state, execution status, failure reason.'],
            ['Zolofy', 'full event timeline', 'Every state transition with actor, detail, and resulting state.'],
            ['Agent', 'allowed next actions', 'What it may call next — and what stays gated until approval.'],
          ].map(([role, surface, body]) => (
            <div key={role} className="bg-white p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{role}</h3>
                <span className="truncate font-mono text-[10px] text-zinc-400">{surface}</span>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── receipt + provider debug ── */}
      <section id="receipt" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="projections"
          title="Buyer receipt. Provider debug view."
          sub="Two projections of the same finalized session — one human-readable, one built for support and reconciliation."
        />
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {/* buyer receipt */}
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <div className="border-b border-zinc-200 bg-zinc-50/60 px-4 py-2 font-mono text-[11px] font-medium text-zinc-500">
              GET /sessions/ocs_swg_prepay_2703/receipt
            </div>
            <div className="px-4 py-2">
              {(
                [
                  ['Intent', 'Groceries under ₹500'],
                  ['Approved cart', '3 items · ₹220'],
                  ['Max amount', '₹500'],
                  ['Payment gate', 'opened after your approval'],
                  ['Order state', 'confirmed by provider (simulated)'],
                  ['Trace ID', 'trc_9f2c41ab'],
                ] as [string, string][]
              ).map(([k, v], i, arr) => (
                <div key={k} className={cls('flex items-baseline justify-between gap-4 py-2.5 text-[12.5px]', i < arr.length - 1 && 'border-b border-zinc-100')}>
                  <span className="shrink-0 text-zinc-500">{k}</span>
                  <span className={cls('text-right text-zinc-900', (k === 'Trace ID') && 'font-mono text-[11.5px]')}>{v}</span>
                </div>
              ))}
            </div>
            <div className="border-t border-zinc-100 px-4 py-2.5 text-[11px] text-zinc-400">
              What the buyer keeps: proof of what they approved and what happened under it.
            </div>
          </div>

          {/* provider debug */}
          <div className="overflow-hidden rounded-lg border border-zinc-200">
            <div className="border-b border-zinc-200 bg-zinc-50/60 px-4 py-2 font-mono text-[11px] font-medium text-zinc-500">
              GET /providers/swiggy-mcp/traces · debug view
            </div>
            <pre className="overflow-auto bg-zinc-950 p-4 font-mono text-[11.5px] leading-[1.8] text-zinc-200">
{`session_id        ocs_swg_prepay_2703
cart_hash         cart_b7a91f
mandate_status    active
payment_gate      open
execution_status  confirmed (simulated)
failure_reason    null`}
            </pre>
            <div className="border-t border-zinc-200 bg-white px-4 py-2.5 text-[11px] text-zinc-400">
              What the provider gets: enough state to debug and reconcile without owning the ledger.
            </div>
          </div>
        </div>
      </section>

      {/* ── mandates / the invariant ── */}
      <section id="mandates" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="mandates"
          title="No agent-triggered payment or execution without a session, an active mandate, and a user-approved boundary."
          sub="The approval boundary is the product. A mandate is approval of one exact trace — exact cart, exact amount, bounded window. Change the cart and the mandate dies with the trace."
        />
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <div className="border-b border-zinc-200 bg-zinc-50/60 px-4 py-2 font-mono text-[11px] font-medium text-zinc-500">
              before approval
            </div>
            <div className="px-4 py-1.5">
              <FieldRow k="requires_user_confirmation" v="true" />
              <FieldRow k="payment_allowed" v={<span className="text-amber-600">false</span>} />
              <FieldRow k="execution_allowed" v={<span className="text-amber-600">false</span>} />
              <FieldRow k="mandate_status" v={<span className="text-amber-600">awaiting_approval</span>} />
            </div>
          </div>
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <div className="border-b border-zinc-200 bg-zinc-50/60 px-4 py-2 font-mono text-[11px] font-medium text-zinc-500">
              after approval
            </div>
            <div className="px-4 py-1.5">
              <FieldRow k="requires_user_confirmation" v="true" />
              <FieldRow k="payment_allowed" v={<span className="text-emerald-600">true</span>} />
              <FieldRow k="execution_allowed" v={<span className="text-emerald-600">true</span>} />
              <FieldRow k="mandate_status" v={<span className="text-emerald-600">active</span>} />
            </div>
          </div>
        </div>
        <p className="mt-4 max-w-2xl text-[12.5px] leading-relaxed text-zinc-500">
          Failure path is first-class: <code className="font-mono text-[11.5px] text-red-700">PRICE_CHANGED → TRACE_INVALIDATED → REAPPROVAL_REQUIRED</code>.
          A stale approval can never authorize a changed cart, and <code className="font-mono text-[11.5px] text-zinc-700">idempotency_key</code> blocks duplicate execution.
        </p>
      </section>

      {/* ── mcp / api surface ── */}
      <section id="mcp" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="mcp / api surface"
          title="Two MCP servers, one boundary, one API direction."
          sub="Provider MCPs stay in charge of catalog, cart, and payment rails. Zolofy MCP supplies the trust layer: signed traces and mandate validation. OpenCommerce holds the session state between them."
        />
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <h3 className="text-[14px] font-semibold tracking-[-0.01em]">Provider MCP <span className="ml-1 font-normal text-zinc-400">e.g. Swiggy MCP</span></h3>
            <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-500">
              Builds the cart, owns pricing and availability, returns <code className="font-mono text-[11.5px]">cart_hash</code> and totals,
              and executes on its own rails after the gate opens.
            </p>
            <div className="mt-4 space-y-1.5">
              {['search_catalog', 'build_cart', 'quote_cart', 'confirm_order'].map((t) => (
                <div key={t} className="flex items-center justify-between rounded border border-zinc-100 bg-zinc-50/60 px-2.5 py-1.5">
                  <code className="font-mono text-[11.5px] text-zinc-700">{t}</code>
                  <span className="font-mono text-[10.5px] text-zinc-400">provider-side</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-zinc-400">
              Swiggy MCP appears as an example provider integration. No official partnership.
              Zolofy never processes provider payments.
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <h3 className="text-[14px] font-semibold tracking-[-0.01em]">Zolofy MCP <span className="ml-1 font-normal text-zinc-400">trust layer · working today</span></h3>
            <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-500">
              Creates signed commerce traces, resolves deterministic prices from merchant formulas,
              and validates mandates before anything executes.
            </p>
            <div className="mt-4 space-y-1.5">
              {['list_products', 'resolve_price', 'create_commerce_trace', 'create_checkout_mandate', 'validate_mandate', 'dispatch_work_order'].map((t) => (
                <div key={t} className="flex items-center justify-between rounded border border-zinc-100 bg-zinc-50/60 px-2.5 py-1.5">
                  <code className="font-mono text-[11.5px] text-zinc-700">{t}</code>
                  <span className="font-mono text-[10.5px] text-zinc-400">zolofy-mcp</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-zinc-400">
              These tools run in the Zolofy prototype today, with pricing resolved deterministically
              in the Convex backend — never by a model.
            </p>
          </div>
        </div>

        {/* API direction */}
        <div className="mt-5 overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50/60 px-4 py-2">
            <span className="font-mono text-[11px] font-medium text-zinc-500">OpenCommerce API · direction</span>
            <span className="font-mono text-[10.5px] text-zinc-400">illustrative — not implemented</span>
          </div>
          <div className="grid sm:grid-cols-2">
            {(
              [
                ['POST /sessions', 'open a session-of-record'],
                ['POST /sessions/:id/events', 'append a state transition'],
                ['POST /sessions/:id/mandate', 'request user approval of a signed trace'],
                ['POST /sessions/:id/payment-gate', 'open or close payment readiness'],
                ['POST /sessions/:id/execute', 'execute under mandate + idempotency key'],
                ['GET /sessions/:id/trace', 'replayable audit artifact'],
                ['GET /sessions/:id/receipt', 'buyer-readable projection'],
                ['GET /providers/:id/traces', 'provider debug and reconciliation view'],
              ] as [string, string][]
            ).map(([ep, desc], i, arr) => (
              <div key={ep} className={cls(
                'flex items-baseline justify-between gap-3 px-4 py-2.5 text-[12px]',
                i < arr.length - 2 && 'border-b border-zinc-100',
                i % 2 === 0 && 'sm:border-r sm:border-zinc-100'
              )}>
                <code className="shrink-0 font-mono text-[11.5px] font-medium text-zinc-950">{ep}</code>
                <span className="text-right text-zinc-500">{desc}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── merchant onboarding ── */}
      <section id="merchants" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="merchants"
          title="Onboard a merchant. Import its offerings. Publish a pilot."
          sub="Create merchant → website → import public offerings → review → configure offering types → draft workspace → preview → publish later. Every merchant gets a schema-driven Merchant Lab, a draft contract, a pilot in draft status, and session/trace namespaces. Imported pricing and availability are flagged until the merchant confirms them."
        />
        <MerchantOnboarding />
      </section>

      {/* ── demo proof ── */}
      <section id="demo" className="mx-auto max-w-6xl scroll-mt-16 border-t border-zinc-200 px-5 py-12">
        <SectionHead
          kicker="demo proof"
          title="Application artifact."
          sub="What this demo shows, and what it deliberately does not claim."
        />
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-1.5">
            {[
              ['Shows', 'a full pre-payment session: intent → cart → signed trace → gate → approval → handoff-allowed → execution → finalized trace'],
              ['Shows', 'the failure path: price change invalidates the trace and forces re-approval'],
              ['Shows', 'duplicate execution prevented by idempotency key'],
              ['Shows', 'deterministic pricing and mandate validation via Zolofy MCP tools'],
              ['Does not claim', 'a Swiggy partnership, real orders, or real payments'],
              ['Does not claim', 'that Zolofy processes or touches payment rails'],
              ['Does not claim', 'an immutable or regulated financial ledger'],
            ].map(([k, v], i, arr) => (
              <div key={i} className={cls('flex gap-4 py-2.5 text-[12.5px]', i < arr.length - 1 && 'border-b border-zinc-100')}>
                <span className={cls('w-24 shrink-0 font-mono text-[11px]', k === 'Shows' ? 'text-emerald-600' : 'text-zinc-400')}>{k}</span>
                <span className="text-zinc-600">{v}</span>
              </div>
            ))}
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <h3 className="text-[14px] font-semibold tracking-[-0.01em]">Related demos in this repo</h3>
            <ul className="mt-3 space-y-2.5 text-[12.5px] leading-relaxed text-zinc-500">
              <li>
                <a href="/demo" className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 hover:decoration-zinc-950">PropertyOps</a>
                {' '}— GuestOps/HostOps service execution on the same stack: guest issue → policy approval → dispatch → signed work order.
              </li>
              <li>
                <a href="/merchant-lab" className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-2 hover:decoration-zinc-950">Merchant Lab</a>
                {' '}— 17 test products with merchant-defined variables and pricing formulas, resolved in the backend.
              </li>
            </ul>
            <p className="mt-4 border-t border-zinc-100 pt-4 text-[11px] leading-relaxed text-zinc-400">
              0 hallucinated prices observed in prototype tests — the model gathers intent; the
              backend resolves every quote.
            </p>
          </div>
        </div>
      </section>

      {/* ── footer ── */}
      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-5 py-6 text-[12px] text-zinc-500 sm:flex-row sm:items-center">
          <span>Zolofy OpenCommerce · session-of-record and trace ledger for agentic commerce</span>
          <span>
            Apache 2.0 ·{' '}
            <a href="https://github.com/zolofy/zolofy-agentic" target="_blank" rel="noopener noreferrer" className="underline decoration-zinc-300 underline-offset-2 hover:decoration-zinc-950">GitHub</a>
            {' '}·{' '}
            <a href="mailto:revanth@zolofy.co" className="underline decoration-zinc-300 underline-offset-2 hover:decoration-zinc-950">revanth@zolofy.co</a>
          </span>
        </div>
      </footer>
    </main>
  );
}
