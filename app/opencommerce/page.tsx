'use client';

import { useMemo, useState } from 'react';

type EventState = 'done' | 'active' | 'blocked' | 'waiting';
type Scenario = 'success' | 'desktop-blocked' | 'recovered';

type TraceEvent = {
  code: string;
  title: string;
  detail: string;
  time: string;
  state: EventState;
};

const sessions = [
  {
    id: 'ocs_swg_2703',
    title: 'Dinner for two under ₹600',
    agent: 'Claude MCP',
    backend: 'Swiggy MCP',
    state: 'recovered',
    amount: '₹548',
    events: 16,
  },
  {
    id: 'ocs_swg_2688',
    title: 'Breakfast reorder',
    agent: 'ChatGPT tool',
    backend: 'Swiggy MCP',
    state: 'payment_pending',
    amount: '₹312',
    events: 9,
  },
  {
    id: 'ocs_air_1191',
    title: 'Airport transfer, 4 pax',
    agent: 'Merchant agent',
    backend: 'Dispatch adapter',
    state: 'executed',
    amount: 'AED 335',
    events: 14,
  },
];

const contractRows = [
  ['Commerce contract', 'swiggy_food_order_v1'],
  ['Agent source', 'MCP client'],
  ['Payment method', 'UPI intent + QR fallback'],
  ['Mandate rule', 'cart hash + max amount + 10 min TTL'],
  ['Execution adapter', 'place_order → confirm_order'],
];

const navItems = ['Sessions', 'Contracts', 'Mandates', 'Traces', 'Adapters'];

const baseEvents: TraceEvent[] = [
  {
    code: 'INTENT_RECEIVED',
    title: 'Buyer intent entered the runtime',
    detail: 'Order dinner for two under ₹600, vegetarian, high protein, delivery to Koramangala.',
    time: '00:00.000',
    state: 'done',
  },
  {
    code: 'SESSION_CREATED',
    title: 'OpenCommerce Session created',
    detail: 'session_id=ocs_swg_2703 · source=Claude MCP · backend=Swiggy MCP',
    time: '00:00.041',
    state: 'done',
  },
  {
    code: 'OFFER_RESOLVED',
    title: 'E-SKU resolved from MCP tools',
    detail: 'Paneer protein bowl ×2 · delivery fee included · total ₹548 · cart_hash=cart_b7a91f',
    time: '00:01.438',
    state: 'done',
  },
  {
    code: 'MANDATE_CREATED',
    title: 'Mandate created before payment',
    detail: 'Scope one-time order · max_amount ₹600 · expires in 10 minutes · no execution without mandate.',
    time: '00:01.821',
    state: 'done',
  },
  {
    code: 'PAYMENT_OPTIONS_RECEIVED',
    title: 'UPI options returned by commerce backend',
    detail: 'UPI intent, QR fallback, web fallback. Runtime records every handoff option.',
    time: '00:02.208',
    state: 'done',
  },
];

const blockedEvent: TraceEvent = {
  code: 'DESKTOP_UPI_BLOCKED',
  title: 'Desktop UPI intent cannot open a payment app',
  detail: 'The runtime does not fail the session. It marks the handoff blocked and selects QR fallback.',
  time: '00:02.611',
  state: 'blocked',
};

const recoveredEvents: TraceEvent[] = [
  {
    code: 'QR_FALLBACK_AVAILABLE',
    title: 'QR fallback generated',
    detail: 'The mandate remains active because cart_hash and max_amount are unchanged.',
    time: '00:02.730',
    state: 'done',
  },
  {
    code: 'PAYMENT_CONFIRMED',
    title: 'Payment confirmed without duplicate attempt',
    detail: 'idempotency_key=idem_6f8e · payment_attempt=upi_9ac · status=success',
    time: '00:09.044',
    state: 'done',
  },
  {
    code: 'EXECUTION_COMPLETED',
    title: 'Swiggy-style adapter executed order',
    detail: 'place_order completed · order_ref=swg_demo_7129 · ETA 28 min',
    time: '00:09.612',
    state: 'done',
  },
  {
    code: 'TRACE_FINALIZED',
    title: 'Commerce Trace finalized',
    detail: '16 events · 1 blocked handoff · 1 recovery · 0 lost state · 0 duplicate payment',
    time: '00:09.900',
    state: 'active',
  },
];

const apiSnippet = `const session = await opencommerce.sessions.create({
  source: "mcp",
  intent: "Order dinner for two under ₹600",
  contract: "swiggy_food_order_v1"
})

const offer = await session.resolve()
await session.requestMandate({ maxAmount: 600, method: "UPI" })
await session.startPaymentHandoff()
await session.execute()`;

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

function statusLabel(state: string) {
  if (state === 'recovered') return 'Recovered';
  if (state === 'executed') return 'Executed';
  if (state === 'payment_pending') return 'Payment pending';
  return state;
}

function Pill({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'blue' | 'green' | 'red' }) {
  const palette = {
    neutral: 'border-zinc-200 bg-white text-zinc-700',
    blue: 'border-blue-200 bg-blue-50 text-blue-700',
    green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    red: 'border-red-200 bg-red-50 text-red-700',
  };
  return <span className={cls('rounded-full border px-2.5 py-1 text-[11px] font-medium', palette[tone])}>{children}</span>;
}

function SoftButton({ children, onClick, primary = false }: { children: React.ReactNode; onClick?: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cls(
        'rounded-full px-4 py-2 text-sm font-medium transition active:scale-[0.99]',
        primary
          ? 'bg-zinc-950 text-white shadow-[0_14px_30px_rgba(24,24,27,0.18)] hover:bg-zinc-800'
          : 'border border-zinc-200 bg-white/80 text-zinc-800 shadow-sm hover:bg-white'
      )}
    >
      {children}
    </button>
  );
}

function EventRow({ event, dim }: { event: TraceEvent; dim?: boolean }) {
  const dot = {
    done: 'bg-zinc-950 ring-zinc-200',
    active: 'bg-blue-500 ring-blue-100',
    blocked: 'bg-red-500 ring-red-100',
    waiting: 'bg-zinc-300 ring-zinc-100',
  }[event.state];

  return (
    <div className={cls('group grid grid-cols-[88px_22px_1fr] gap-3 rounded-2xl px-3 py-3 transition', dim ? 'opacity-45' : 'hover:bg-zinc-50')}>
      <div className="pt-0.5 font-mono text-[11px] text-zinc-400">{event.time}</div>
      <div className="relative flex justify-center">
        <span className={cls('mt-1 h-2.5 w-2.5 rounded-full ring-4', dot)} />
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700">{event.code}</code>
          {event.state === 'blocked' ? <Pill tone="red">blocked</Pill> : null}
          {event.code === 'TRACE_FINALIZED' ? <Pill tone="green">trace ready</Pill> : null}
        </div>
        <h4 className="mt-1 text-sm font-semibold tracking-[-0.01em] text-zinc-950">{event.title}</h4>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-zinc-500">{event.detail}</p>
      </div>
    </div>
  );
}

function InspectorCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-3xl border border-zinc-200/80 bg-white/75 p-4 shadow-[0_18px_45px_rgba(24,24,27,0.06)] backdrop-blur-xl">
      <div className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">{title}</div>
      {children}
    </div>
  );
}

export default function OpenCommercePage() {
  const [scenario, setScenario] = useState<Scenario>('recovered');
  const [copied, setCopied] = useState(false);

  const events = useMemo(() => {
    if (scenario === 'success') {
      return [
        ...baseEvents,
        {
          code: 'PAYMENT_CONFIRMED',
          title: 'Mobile UPI payment confirmed',
          detail: 'The buyer approved in a UPI app. Session advances to execution with the mandate consumed once.',
          time: '00:05.114',
          state: 'done' as EventState,
        },
        ...recoveredEvents.slice(2),
      ];
    }
    if (scenario === 'desktop-blocked') return [...baseEvents, blockedEvent];
    return [...baseEvents, blockedEvent, ...recoveredEvents];
  }, [scenario]);

  const trace = useMemo(
    () => ({
      session_id: 'ocs_swg_2703',
      purpose: 'Swiggy MCP UPI enablement lab',
      original_intent: 'Order dinner for two under ₹600, vegetarian, high protein, delivery to Koramangala.',
      state: scenario === 'desktop-blocked' ? 'payment_handoff_blocked' : scenario === 'success' ? 'executed' : 'recovered_and_executed',
      cart_hash: 'cart_b7a91f',
      e_sku: { id: 'esku_swg_548', amount: 548, currency: 'INR', expires_in: '10m' },
      mandate: { id: 'mand_6f8e', scope: 'one_time_order', max_amount: 600, status: scenario === 'desktop-blocked' ? 'active' : 'consumed' },
      payment_handoff: {
        method: 'UPI',
        primary: 'upi_intent',
        recovery: scenario === 'success' ? null : 'qr_fallback',
        idempotency_key: 'idem_6f8e',
      },
      events: events.map((event) => event.code),
    }),
    [events, scenario]
  );

  async function copyTrace() {
    await navigator.clipboard.writeText(JSON.stringify(trace, null, 2));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <main className="min-h-screen bg-[#f5f5f7] text-zinc-950">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(circle_at_50%_0%,rgba(10,132,255,0.18),transparent_58%),linear-gradient(180deg,rgba(255,255,255,0.96),rgba(245,245,247,0))]" />

      <nav className="sticky top-0 z-40 border-b border-zinc-200/70 bg-[#f5f5f7]/78 backdrop-blur-2xl">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-5 sm:px-8">
          <a href="/" className="text-sm font-semibold tracking-[-0.02em]">Zolofy OpenCommerce</a>
          <div className="hidden items-center gap-6 text-sm text-zinc-500 md:flex">
            <a href="#console" className="hover:text-zinc-950">Console</a>
            <a href="#trace" className="hover:text-zinc-950">Trace</a>
            <a href="#swiggy" className="hover:text-zinc-950">Swiggy MCP</a>
            <a href="#hub71" className="hover:text-zinc-950">Hub71 proof</a>
          </div>
          <a href="#console" className="rounded-full bg-zinc-950 px-4 py-2 text-sm font-medium text-white">Run session</a>
        </div>
      </nav>

      <section className="relative mx-auto max-w-7xl px-5 pb-10 pt-16 sm:px-8 lg:pt-20">
        <div className="mx-auto max-w-4xl text-center">
          <div className="mb-5 flex justify-center gap-2">
            <Pill tone="blue">Swiggy MCP UPI lab</Pill>
            <Pill>Hub71 application artifact</Pill>
            <Pill>Demo only</Pill>
          </div>
          <h1 className="text-5xl font-semibold leading-[0.95] tracking-[-0.07em] text-zinc-950 sm:text-7xl lg:text-8xl">
            The session-of-record for agentic commerce.
          </h1>
          <p className="mx-auto mt-6 max-w-3xl text-lg leading-8 text-zinc-600 sm:text-xl">
            OpenCommerce gives MCP builders and AI commerce teams a serious runtime for intent, E-SKUs, mandates, UPI handoff, execution, recovery, and trace — across agents and commerce backends.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <SoftButton primary onClick={() => setScenario('recovered')}>Run recovered UPI session</SoftButton>
            <SoftButton onClick={() => setScenario('desktop-blocked')}>Simulate desktop UPI block</SoftButton>
          </div>
        </div>
      </section>

      <section id="console" className="relative mx-auto max-w-7xl px-4 pb-16 sm:px-8">
        <div className="overflow-hidden rounded-[2rem] border border-zinc-200/90 bg-white/70 shadow-[0_30px_90px_rgba(24,24,27,0.12)] backdrop-blur-2xl">
          <div className="flex items-center justify-between border-b border-zinc-200/80 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
              <span className="h-3 w-3 rounded-full bg-[#ffbd2e]" />
              <span className="h-3 w-3 rounded-full bg-[#28c840]" />
            </div>
            <div className="hidden rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-500 md:block">⌘K&nbsp;&nbsp; create session · replay trace · simulate failure</div>
            <Pill tone={scenario === 'desktop-blocked' ? 'red' : 'green'}>{scenario === 'desktop-blocked' ? 'handoff blocked' : 'state consistent'}</Pill>
          </div>

          <div className="grid min-h-[720px] lg:grid-cols-[220px_1fr_330px]">
            <aside className="border-b border-zinc-200/80 bg-zinc-50/70 p-4 lg:border-b-0 lg:border-r">
              <div className="mb-5 text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-400">OpenCommerce</div>
              <div className="space-y-1">
                {navItems.map((item, index) => (
                  <button
                    key={item}
                    className={cls('flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm font-medium', index === 0 ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-500 hover:bg-white/70 hover:text-zinc-950')}
                    type="button"
                  >
                    <span>{item}</span>
                    {index === 0 ? <span className="text-xs text-zinc-400">3</span> : null}
                  </button>
                ))}
              </div>

              <div className="mt-7 text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-400">Active sessions</div>
              <div className="mt-3 space-y-2">
                {sessions.map((session, index) => (
                  <div key={session.id} className={cls('rounded-2xl border p-3', index === 0 ? 'border-zinc-300 bg-white shadow-sm' : 'border-transparent bg-white/45')}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="truncate font-mono text-[11px] text-zinc-500">{session.id}</div>
                      <span className={cls('h-2 w-2 rounded-full', session.state === 'recovered' ? 'bg-emerald-500' : session.state === 'executed' ? 'bg-blue-500' : 'bg-amber-500')} />
                    </div>
                    <div className="mt-2 text-sm font-semibold tracking-[-0.01em]">{session.title}</div>
                    <div className="mt-1 text-xs text-zinc-500">{session.agent} · {session.amount}</div>
                    <div className="mt-3 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>{statusLabel(session.state)}</span>
                      <span>{session.events} events</span>
                    </div>
                  </div>
                ))}
              </div>
            </aside>

            <section className="bg-white p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200 pb-5">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">Session / ocs_swg_2703</div>
                  <h2 className="mt-2 text-3xl font-semibold tracking-[-0.05em] sm:text-4xl">Swiggy MCP UPI checkout run</h2>
                  <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-500">A compelling integration demo: one agent, one commerce backend, one UPI failure, one recovered session, one trace. No real order or payment is created.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <SoftButton onClick={() => setScenario('success')}>Happy path</SoftButton>
                  <SoftButton onClick={() => setScenario('desktop-blocked')}>Break UPI</SoftButton>
                  <SoftButton primary onClick={() => setScenario('recovered')}>Recover</SoftButton>
                </div>
              </div>

              <div className="mt-5 grid gap-4 md:grid-cols-3">
                {[
                  ['No lost state', '16 trace events'],
                  ['No duplicate payment', 'idempotency_key locked'],
                  ['Mandate protected', 'price changes require reconfirmation'],
                ].map(([title, value]) => (
                  <div key={title} className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                    <div className="text-xs text-zinc-400">{title}</div>
                    <div className="mt-1 text-sm font-semibold text-zinc-950">{value}</div>
                  </div>
                ))}
              </div>

              <div className="mt-6 rounded-3xl border border-zinc-200 bg-white p-2">
                {events.map((event, index) => <EventRow key={`${event.code}-${index}`} event={event} />)}
                {scenario === 'desktop-blocked' ? (
                  <div className="mx-3 mb-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                    Runtime paused safely. Mandate remains active. Next action: generate QR fallback or request mobile handoff.
                  </div>
                ) : null}
              </div>
            </section>

            <aside className="space-y-4 border-t border-zinc-200/80 bg-zinc-50/70 p-4 lg:border-l lg:border-t-0">
              <InspectorCard title="Mandate">
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between"><span className="text-zinc-500">Status</span><strong>{scenario === 'desktop-blocked' ? 'Active' : 'Consumed once'}</strong></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Max amount</span><strong>₹600</strong></div>
                  <div className="flex justify-between"><span className="text-zinc-500">Cart hash</span><code className="text-xs">cart_b7a91f</code></div>
                  <div className="rounded-2xl bg-zinc-100 p-3 text-xs leading-5 text-zinc-600">No payment or execution without an active mandate. Any material price or cart change invalidates it.</div>
                </div>
              </InspectorCard>

              <InspectorCard title="UPI handoff">
                <div className="space-y-2">
                  {[
                    ['upi_intent_generated', 'done'],
                    ['desktop_handoff_required', scenario === 'success' ? 'skipped' : 'blocked'],
                    ['qr_fallback_available', scenario === 'success' ? 'not needed' : scenario === 'desktop-blocked' ? 'ready' : 'used'],
                    ['payment_confirmed', scenario === 'desktop-blocked' ? 'waiting' : 'success'],
                  ].map(([name, value]) => (
                    <div key={name} className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-xs">
                      <code className="text-zinc-500">{name}</code>
                      <span className="font-medium text-zinc-900">{value}</span>
                    </div>
                  ))}
                </div>
              </InspectorCard>

              <InspectorCard title="Commerce contract">
                <div className="space-y-2">
                  {contractRows.map(([key, value]) => (
                    <div key={key}>
                      <div className="text-[11px] uppercase tracking-[0.15em] text-zinc-400">{key}</div>
                      <div className="mt-0.5 text-sm font-medium text-zinc-900">{value}</div>
                    </div>
                  ))}
                </div>
              </InspectorCard>
            </aside>
          </div>
        </div>
      </section>

      <section id="trace" className="mx-auto grid max-w-7xl gap-6 px-5 py-12 sm:px-8 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.22em] text-blue-600">Trace is the artifact</div>
          <h2 className="mt-3 text-4xl font-semibold tracking-[-0.055em] sm:text-5xl">A demo that ends with evidence, not adjectives.</h2>
          <p className="mt-5 max-w-xl leading-7 text-zinc-600">Apple-quality infrastructure design means a concrete demo, a failure, a recovery, and a trace a new developer can inspect in under 30 seconds. That is the Hub71 proof artifact.</p>
          <div className="mt-6 flex gap-3">
            <SoftButton primary onClick={copyTrace}>{copied ? 'Copied trace' : 'Copy trace JSON'}</SoftButton>
            <SoftButton onClick={() => setScenario('recovered')}>Replay recovered state</SoftButton>
          </div>
        </div>
        <pre className="overflow-auto rounded-[1.75rem] border border-zinc-200 bg-zinc-950 p-5 text-xs leading-6 text-zinc-100 shadow-[0_30px_80px_rgba(24,24,27,0.18)]">
          {JSON.stringify(trace, null, 2)}
        </pre>
      </section>

      <section id="swiggy" className="mx-auto max-w-7xl px-5 py-12 sm:px-8">
        <div className="rounded-[2rem] border border-zinc-200 bg-white p-6 shadow-[0_24px_70px_rgba(24,24,27,0.08)] sm:p-8">
          <div className="grid gap-8 lg:grid-cols-[0.82fr_1.18fr]">
            <div>
              <Pill tone="blue">Swiggy Builders Club direction</Pill>
              <h2 className="mt-4 text-4xl font-semibold tracking-[-0.055em]">Validation through payment-state reality.</h2>
              <p className="mt-5 leading-7 text-zinc-600">The wedge is not “can an agent find food?” The wedge is whether a commerce team can trust the full loop: find, build order, authorize, hand off UPI, recover failures, execute, and inspect the session.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ['Trust before payment', 'Mandate captures exact cart, amount, scope, and expiry.'],
                ['Desktop UPI dead-end', 'Runtime detects blocked intent and switches to QR fallback.'],
                ['Atomicity', 'Cart hash, mandate, payment attempt, and order ref stay linked.'],
                ['Enterprise QA', 'Every tool call and recovery step is traceable.'],
              ].map(([title, body]) => (
                <div key={title} className="rounded-3xl bg-zinc-50 p-5">
                  <h3 className="text-lg font-semibold tracking-[-0.03em]">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-zinc-600">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="hub71" className="mx-auto max-w-7xl px-5 py-12 sm:px-8">
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="rounded-[2rem] border border-zinc-200 bg-white p-6 lg:col-span-2">
            <div className="text-xs font-semibold uppercase tracking-[0.22em] text-zinc-400">Developer surface</div>
            <h2 className="mt-3 text-4xl font-semibold tracking-[-0.055em]">Five calls. One tracked transaction.</h2>
            <p className="mt-4 leading-7 text-zinc-600">The interface should feel inevitable: create a session, resolve the offer, request a mandate, start handoff, execute, inspect trace.</p>
            <pre className="mt-6 overflow-auto rounded-3xl bg-zinc-950 p-5 text-xs leading-6 text-zinc-100">{apiSnippet}</pre>
          </div>
          <div className="rounded-[2rem] border border-zinc-200 bg-white p-6">
            <div className="text-xs font-semibold uppercase tracking-[0.22em] text-zinc-400">Hub71 story</div>
            <h3 className="mt-3 text-2xl font-semibold tracking-[-0.04em]">Not a deck. A working commerce session.</h3>
            <ul className="mt-5 space-y-3 text-sm leading-6 text-zinc-600">
              <li>• Enterprise-grade session object</li>
              <li>• MCP + UPI enablement scenario</li>
              <li>• Failure recovery shown in product</li>
              <li>• Trace as audit/debug artifact</li>
              <li>• Demo-only, no real payment or order</li>
            </ul>
          </div>
        </div>
      </section>

      <footer className="mx-auto max-w-7xl px-5 py-10 text-sm text-zinc-500 sm:px-8">
        OpenCommerce by Zolofy · session-of-record for agentic commerce · inspired by Apple-level product craft, expressed as a serious 2026 developer tool.
      </footer>
    </main>
  );
}
