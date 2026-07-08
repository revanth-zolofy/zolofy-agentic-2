'use client';

import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';

const steps = [
  'created',
  'intent_parsed',
  'resolving',
  'resolved',
  'awaiting_confirmation',
  'mandate_active',
  'payment_options_received',
  'payment_pending',
  'payment_confirmed',
  'execution_pending',
  'executed',
  'trace_generated',
] as const;

type Step = (typeof steps)[number];

type Pillar = {
  title: string;
  eyebrow: string;
  description: string;
  items: string[];
};

const stepLabels: Record<Step, string> = {
  created: 'Session created',
  intent_parsed: 'Intent parsed',
  resolving: 'Resolving',
  resolved: 'E-SKU resolved',
  awaiting_confirmation: 'Awaiting mandate',
  mandate_active: 'Mandate active',
  payment_options_received: 'Payment options',
  payment_pending: 'Payment pending',
  payment_confirmed: 'Payment confirmed',
  execution_pending: 'Execution pending',
  executed: 'Executed',
  trace_generated: 'Trace generated',
};

const actions: { label: string; to: number; hint: string }[] = [
  { label: 'Start session', to: 1, hint: 'Create the OpenCommerce Session from agent intent.' },
  { label: 'Resolve offer', to: 4, hint: 'Apply the Commerce Contract and mint an E-SKU/cart plan.' },
  { label: 'Sign mandate', to: 6, hint: 'Authorize the exact cart hash, amount, scope, and expiry.' },
  { label: 'Start payment handoff', to: 8, hint: 'Track UPI/QR/mobile handoff as state, not as a button.' },
  { label: 'Execute adapter', to: 10, hint: 'Send the authorized session to the downstream commerce system.' },
  { label: 'Generate trace', to: 11, hint: 'Produce the ordered evidence trail for inspection and audit.' },
];

const pillars: Pillar[] = [
  {
    title: 'Agent Gateway',
    eyebrow: 'Where agents enter',
    description: 'One agent-facing interface for MCP, tool calls, REST, and future protocols.',
    items: ['create_session', 'resolve_offer', 'request_mandate', 'start_payment_handoff', 'execute', 'get_trace'],
  },
  {
    title: 'Commerce Contract',
    eyebrow: 'Define once',
    description: 'Platform and merchant rules for how commerce is allowed to resolve and execute.',
    items: ['catalog constraints', 'pricing rules', 'availability', 'checkout policy', 'mandate policy', 'trace policy'],
  },
  {
    title: 'Session Runtime',
    eyebrow: 'State machine',
    description: 'The durable runtime that tracks lifecycle, cart/order state, failures, and recovery.',
    items: ['intent state', 'cart/order state', 'offer state', 'mandate state', 'execution state', 'failure state'],
  },
  {
    title: 'Mandate + Payment Handoff',
    eyebrow: 'Trust layer',
    description: 'Explicit authorization plus cross-device payment handoff state for UPI and beyond.',
    items: ['approved scope', 'max amount', 'cart hash', 'payment attempts', 'QR fallback', 'retry rules'],
  },
  {
    title: 'Execution Adapters',
    eyebrow: 'Commerce backends',
    description: 'Connect agent sessions to downstream commerce systems without replacing them.',
    items: ['Swiggy-style MCP', 'Shopify', 'Stripe', 'Adyen', 'marketplaces', 'custom APIs'],
  },
  {
    title: 'Commerce Trace',
    eyebrow: 'Evidence trail',
    description: 'Ordered events for debugging, session inspection, authorization audit, and replay.',
    items: ['intent', 'tool calls', 'cart changes', 'mandate', 'payment attempts', 'final outcome'],
  },
];

const apiRoutes = [
  'POST /sessions',
  'GET  /sessions/:id',
  'POST /sessions/:id/intent',
  'POST /sessions/:id/resolve',
  'POST /sessions/:id/mandates',
  'POST /sessions/:id/payment-options',
  'POST /sessions/:id/payment-attempts',
  'POST /sessions/:id/execute',
  'POST /sessions/:id/recover',
  'GET  /sessions/:id/lifecycle',
  'GET  /sessions/:id/trace',
  'GET  /sessions/:id/events',
];

const sessionObject = `OpenCommerceSession {
  session_id: "ocs_7f42"
  protocol_source: "mcp"
  agent_id: "swiggy_builder_agent"
  user_intent: "order dinner for two under ₹600"
  parsed_constraints: { diet, budget, location }
  commerce_context: { platform, merchant, currency }
  contract_version: "food_order_v1"
  cart_or_order_state: "resolved"
  resolved_offer: E_SKU
  mandate: Mandate | null
  payment_state: PaymentHandoffState
  execution_state: ExecutionState
  failure_state: RecoveryState
  lifecycle_status: Step
  trace: CommerceTrace
}`;

const resolveResponse = `{
  "session_id": "ocs_7f42",
  "status": "resolved",
  "resolved_offer": {
    "type": "e_sku",
    "offer_id": "esku_food_548",
    "title": "Vegetarian high-protein dinner for two",
    "amount": 548,
    "currency": "INR",
    "expires_at": "2026-07-08T12:20:00Z",
    "cart_hash": "cart_b7a91f",
    "requires_mandate": true
  }
}`;

const traceJson = `{
  "session_id": "ocs_7f42",
  "original_intent": "Order dinner for two under ₹600, vegetarian, high protein, delivery to Koramangala.",
  "parsed_constraints": {
    "budget": 600,
    "serves": 2,
    "diet": "vegetarian",
    "preference": "high protein",
    "location": "Koramangala"
  },
  "mcp_calls": [
    "search_restaurants",
    "get_menu",
    "build_cart",
    "validate_cart",
    "get_payment_options",
    "place_order"
  ],
  "cart_hash": "cart_b7a91f",
  "mandate": {
    "scope": "one_time_order",
    "max_amount": 600,
    "approved_amount": 548,
    "status": "active_then_consumed"
  },
  "payment_attempts": [
    { "method": "UPI", "handoff": "qr_fallback", "state": "success" }
  ],
  "execution_result": "executed",
  "recovery_steps": [],
  "trace_id": "oct_91c4",
  "inspection_url": "https://zolofy.co/trace/oct_91c4"
}`;

const pageStyle: CSSProperties = {
  minHeight: '100vh',
  background:
    'radial-gradient(circle at top left, rgba(92,78,255,0.22), transparent 32rem), radial-gradient(circle at 80% 10%, rgba(0,212,255,0.18), transparent 28rem), #070913',
  color: '#F7F8FF',
};

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

function Badge({ children, tone = 'default' }: { children: React.ReactNode; tone?: 'default' | 'green' | 'amber' | 'blue' }) {
  const tones = {
    default: 'border-white/10 bg-white/8 text-slate-200',
    green: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200',
    amber: 'border-amber-400/25 bg-amber-400/10 text-amber-200',
    blue: 'border-cyan-400/25 bg-cyan-400/10 text-cyan-200',
  };
  return <span className={cn('rounded-full border px-3 py-1 text-xs font-medium', tones[tone])}>{children}</span>;
}

function Section({ id, eyebrow, title, children }: { id?: string; eyebrow?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mx-auto w-full max-w-7xl px-5 py-14 sm:px-8">
      {eyebrow ? <div className="mb-3 text-xs font-semibold uppercase tracking-[0.24em] text-cyan-300">{eyebrow}</div> : null}
      <h2 className="max-w-4xl text-3xl font-semibold tracking-[-0.04em] text-white sm:text-5xl">{title}</h2>
      <div className="mt-8">{children}</div>
    </section>
  );
}

function CodeBlock({ children, compact = false }: { children: string; compact?: boolean }) {
  return (
    <pre className={cn('overflow-auto rounded-3xl border border-white/10 bg-black/55 text-left font-mono text-xs leading-relaxed text-cyan-50 shadow-2xl shadow-black/25', compact ? 'p-4' : 'p-6')}>
      {children}
    </pre>
  );
}

function StatusDot({ active, complete }: { active: boolean; complete: boolean }) {
  return (
    <span
      className={cn(
        'mt-1 h-2.5 w-2.5 shrink-0 rounded-full ring-4',
        active ? 'bg-cyan-300 ring-cyan-300/15' : complete ? 'bg-emerald-300 ring-emerald-300/10' : 'bg-slate-600 ring-white/5'
      )}
    />
  );
}

export default function OpenCommercePage() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const activeStep = steps[activeIndex];

  const mandateActive = activeIndex >= 5;
  const paymentStarted = activeIndex >= 7;
  const executed = activeIndex >= 10;
  const traceReady = activeIndex >= 11;

  const commerceState = useMemo(
    () => ({
      session_id: 'ocs_7f42',
      source: 'MCP client',
      e_sku: activeIndex >= 3 ? 'esku_food_548' : 'pending',
      cart_hash: activeIndex >= 3 ? 'cart_b7a91f' : 'not_resolved',
      mandate: mandateActive ? 'active' : activeIndex >= 4 ? 'awaiting_user' : 'not_requested',
      payment: paymentStarted ? (activeIndex >= 8 ? 'success_via_qr_fallback' : 'pending') : 'not_started',
      execution: executed ? 'executed' : activeIndex >= 9 ? 'pending_adapter' : 'not_started',
      trace: traceReady ? 'oct_91c4' : 'not_generated',
    }),
    [activeIndex, executed, mandateActive, paymentStarted, traceReady]
  );

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 1400);
    } catch {
      setCopied('Copy blocked');
      window.setTimeout(() => setCopied(null), 1400);
    }
  }

  return (
    <main style={pageStyle}>
      <nav className="sticky top-0 z-30 border-b border-white/10 bg-[#070913]/80 px-5 py-4 backdrop-blur-xl sm:px-8">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <a href="/" className="text-sm font-semibold tracking-[-0.02em] text-white">Zolofy / OpenCommerce</a>
          <div className="hidden items-center gap-5 text-sm text-slate-300 md:flex">
            <a href="#runtime" className="hover:text-white">Runtime</a>
            <a href="#session" className="hover:text-white">Session object</a>
            <a href="#pillars" className="hover:text-white">Six pillars</a>
            <a href="#trace" className="hover:text-white">Trace</a>
          </div>
          <a href="#runtime" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#070913] shadow-lg shadow-cyan-500/10">Run session demo</a>
        </div>
      </nav>

      <header className="mx-auto grid min-h-[78vh] max-w-7xl items-center gap-12 px-5 py-20 sm:px-8 lg:grid-cols-[1.05fr_0.95fr]">
        <div>
          <div className="mb-6 flex flex-wrap gap-2">
            <Badge tone="blue">Session-of-record</Badge>
            <Badge>MCP-ready</Badge>
            <Badge>Agentic commerce infrastructure</Badge>
          </div>
          <h1 className="max-w-5xl text-5xl font-semibold leading-[0.95] tracking-[-0.07em] text-white sm:text-7xl lg:text-8xl">
            Agentic commerce needs a session of record.
          </h1>
          <p className="mt-7 max-w-3xl text-lg leading-8 text-slate-300 sm:text-xl">
            OpenCommerce by Zolofy gives MCP builders and AI commerce teams one runtime to track intent, cart/order state, E-SKUs, mandates, payment handoff, execution, failure recovery, and commerce traces across any AI agent or commerce backend.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <a href="#runtime" className="rounded-full bg-cyan-300 px-6 py-3 text-sm font-bold text-slate-950 shadow-2xl shadow-cyan-400/20">Run session demo</a>
            <a href="#session" className="rounded-full border border-white/15 bg-white/10 px-6 py-3 text-sm font-bold text-white hover:bg-white/15">View session object</a>
          </div>
          <div className="mt-8 flex flex-wrap gap-2 text-xs text-slate-300">
            {['Agent Gateway', 'Mandates', 'Payment handoff state', 'Execution adapters', 'Commerce Trace'].map((item) => (
              <span key={item} className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5">{item}</span>
            ))}
          </div>
        </div>

        <div className="rounded-[2rem] border border-white/10 bg-white/[0.06] p-4 shadow-2xl shadow-black/30 backdrop-blur-xl">
          <div className="rounded-[1.5rem] border border-white/10 bg-[#090D1C] p-5">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <div className="text-xs uppercase tracking-[0.22em] text-cyan-300">Live session</div>
                <div className="mt-1 text-lg font-semibold text-white">ocs_7f42</div>
              </div>
              <Badge tone={traceReady ? 'green' : 'amber'}>{stepLabels[activeStep]}</Badge>
            </div>
            <div className="space-y-4">
              {steps.slice(0, 8).map((step, index) => (
                <div key={step} className="flex items-start gap-3 rounded-2xl border border-white/8 bg-white/[0.035] p-3">
                  <StatusDot active={index === activeIndex} complete={index < activeIndex} />
                  <div>
                    <div className="text-sm font-medium text-white">{stepLabels[step]}</div>
                    <div className="mt-1 text-xs text-slate-400">{index <= activeIndex ? 'Recorded in session state' : 'Waiting for lifecycle transition'}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </header>

      <Section eyebrow="Why now" title="Browser sessions were built for human clicks. Agentic commerce breaks that model.">
        <div className="grid gap-4 md:grid-cols-3">
          {[
            ['Human ecommerce primitives', 'browser session, cart, checkout, payment authorization, order confirmation, receipt, support log'],
            ['Agentic commerce reality', 'agents act across tools, carts are generated dynamically, payment may move across devices, failures happen between tool calls and execution'],
            ['New primitive required', 'the OpenCommerce Session records what was asked, resolved, authorized, handed off, executed, recovered, and traced'],
          ].map(([title, body]) => (
            <div key={title} className="rounded-3xl border border-white/10 bg-white/[0.06] p-6">
              <h3 className="text-xl font-semibold tracking-[-0.03em] text-white">{title}</h3>
              <p className="mt-4 leading-7 text-slate-300">{body}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section id="session" eyebrow="Central object" title="The OpenCommerce Session is where intent becomes stateful, authorized commerce.">
        <div className="grid gap-6 lg:grid-cols-[0.92fr_1.08fr]">
          <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-7">
            <h3 className="text-2xl font-semibold tracking-[-0.04em] text-white">Human commerce had browser sessions. Agentic commerce needs OpenCommerce Sessions.</h3>
            <p className="mt-5 leading-7 text-slate-300">
              The session is not the agent, the checkout, or the payment processor. It is the session-of-record for authorization, state, execution, recovery, and trace across any agent or commerce backend.
            </p>
            <div className="mt-6 grid gap-3">
              {['No payment or execution without an active mandate', 'Any material cart or price change invalidates the mandate', 'No duplicate active mandate for the same cart/order hash', 'Every failure creates a recoverable or auditable session state'].map((item) => (
                <div key={item} className="rounded-2xl border border-emerald-300/15 bg-emerald-300/10 p-4 text-sm text-emerald-100">{item}</div>
              ))}
            </div>
          </div>
          <CodeBlock>{sessionObject}</CodeBlock>
        </div>
      </Section>

      <Section id="runtime" eyebrow="Interactive runtime" title="Run an OpenCommerce Session from intent to trace.">
        <div className="rounded-[2rem] border border-white/10 bg-white/[0.055] p-4 shadow-2xl shadow-black/30">
          <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr_0.9fr]">
            <div className="rounded-3xl border border-white/10 bg-[#0A0E1D] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-semibold text-white">Agent intent</h3>
                <Badge tone="blue">MCP client</Badge>
              </div>
              <div className="rounded-2xl bg-white/[0.06] p-4 text-sm leading-7 text-slate-200">
                “Order dinner for two under ₹600, vegetarian, high protein, delivery to Koramangala.”
              </div>
              <div className="mt-5 space-y-3">
                {[
                  ['budget', '₹600'],
                  ['serves', '2'],
                  ['diet', 'vegetarian'],
                  ['preference', 'high protein'],
                  ['location', 'Koramangala'],
                ].map(([key, value]) => (
                  <div key={key} className="flex items-center justify-between rounded-2xl border border-white/8 bg-white/[0.035] px-4 py-3 text-sm">
                    <span className="text-slate-400">{key}</span>
                    <span className="font-medium text-white">{value}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-[#0A0E1D] p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-white">Runtime lifecycle</h3>
                <Badge tone={traceReady ? 'green' : 'amber'}>{stepLabels[activeStep]}</Badge>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {steps.map((step, index) => (
                  <div key={step} className={cn('rounded-2xl border p-3 transition', index === activeIndex ? 'border-cyan-300/40 bg-cyan-300/10' : index < activeIndex ? 'border-emerald-300/25 bg-emerald-300/10' : 'border-white/8 bg-white/[0.03]')}>
                    <div className="flex items-center gap-2">
                      <StatusDot active={index === activeIndex} complete={index < activeIndex} />
                      <div className="text-xs font-medium text-white">{step}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {actions.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() => setActiveIndex(action.to)}
                    className="rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-left text-sm font-semibold text-white transition hover:border-cyan-300/35 hover:bg-cyan-300/10"
                    title={action.hint}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setActiveIndex(0)} className="mt-3 text-sm font-medium text-slate-400 hover:text-white">Reset session</button>
            </div>

            <div className="rounded-3xl border border-white/10 bg-[#0A0E1D] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-semibold text-white">Commerce state</h3>
                <Badge>{commerceState.session_id}</Badge>
              </div>
              <div className="space-y-3">
                {Object.entries(commerceState).map(([key, value]) => (
                  <div key={key} className="rounded-2xl border border-white/8 bg-white/[0.035] p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-slate-500">{key}</div>
                    <div className="mt-1 break-words text-sm font-medium text-white">{value}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Section id="pillars" eyebrow="Product architecture" title="Six pillars, one session-of-record.">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {pillars.map((pillar) => (
            <div key={pillar.title} className="rounded-3xl border border-white/10 bg-white/[0.06] p-6">
              <div className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">{pillar.eyebrow}</div>
              <h3 className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-white">{pillar.title}</h3>
              <p className="mt-4 min-h-20 leading-7 text-slate-300">{pillar.description}</p>
              <div className="mt-5 flex flex-wrap gap-2">
                {pillar.items.map((item) => <Badge key={item}>{item}</Badge>)}
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section eyebrow="Payment wedge" title="Payment handoff is stateful, not a button.">
        <div className="grid gap-6 lg:grid-cols-[0.88fr_1.12fr]">
          <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-7">
            <p className="text-lg leading-8 text-slate-300">
              UPI and cross-device flows reveal why agentic commerce needs session infrastructure. Desktop intent links, QR fallback, pending states, retries, and order reconciliation all need to live inside the commerce session.
            </p>
            <p className="mt-5 rounded-2xl border border-cyan-300/20 bg-cyan-300/10 p-4 text-sm leading-6 text-cyan-100">
              Payment is one part of the session. OpenCommerce is broader: authorization, state, execution, recovery, and trace.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {['payment_options_received', 'upi_intent_generated', 'desktop_handoff_required', 'qr_fallback_available', 'mobile_deeplink_available', 'payment_pending', 'payment_success', 'payment_failed', 'retry_available', 'mandate_reconfirmation_required'].map((state) => (
              <div key={state} className="rounded-2xl border border-white/10 bg-[#0A0E1D] p-4 font-mono text-xs text-slate-200">{state}</div>
            ))}
          </div>
        </div>
      </Section>

      <Section eyebrow="Developer surface" title="An API shape for agent-led commerce sessions.">
        <div className="grid gap-6 lg:grid-cols-[0.85fr_1.15fr]">
          <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-6">
            <div className="grid gap-2">
              {apiRoutes.map((route) => <div key={route} className="rounded-xl border border-white/8 bg-black/30 px-4 py-2 font-mono text-xs text-slate-200">{route}</div>)}
            </div>
          </div>
          <div>
            <CodeBlock>{resolveResponse}</CodeBlock>
          </div>
        </div>
      </Section>

      <Section id="trace" eyebrow="Commerce Trace" title="Replay, inspect, and audit the agentic commerce session.">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <CodeBlock>{traceJson}</CodeBlock>
            <button type="button" onClick={() => copy('Trace JSON copied', traceJson)} className="mt-4 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-slate-950">
              {copied === 'Trace JSON copied' ? 'Copied' : 'Copy trace JSON'}
            </button>
          </div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-7">
            <h3 className="text-2xl font-semibold tracking-[-0.04em] text-white">What teams can answer</h3>
            <div className="mt-5 space-y-3">
              {['What did the user ask?', 'What did the agent infer?', 'What cart/order was approved?', 'What changed before payment?', 'Was there an active mandate?', 'Did payment and execution reconcile?', 'Where did the session fail or recover?'].map((question) => (
                <div key={question} className="rounded-2xl border border-white/8 bg-white/[0.035] p-4 text-sm text-slate-200">{question}</div>
              ))}
            </div>
          </div>
        </div>
      </Section>

      <Section eyebrow="Validation direction" title="Designed for MCP commerce teams moving from recommendation to transaction.">
        <div className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-white/[0.09] to-cyan-300/[0.07] p-8 sm:p-10">
          <p className="max-w-4xl text-xl leading-9 text-slate-200">
            AI commerce teams are trying to complete the full loop: find what the user wants, build the order, collect authorization, handle payment, execute, and recover from failure. OpenCommerce gives that loop a session-of-record.
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {['Swiggy-style MCP flows', 'Quick commerce and food ordering', 'Marketplaces, travel, services, and agent-led checkout'].map((item) => (
              <div key={item} className="rounded-3xl border border-white/10 bg-black/25 p-5 text-slate-200">{item}</div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#runtime" className="rounded-full bg-cyan-300 px-6 py-3 text-sm font-bold text-slate-950">Run the OpenCommerce Session demo</a>
            <button type="button" onClick={() => copy('Session object copied', sessionObject)} className="rounded-full border border-white/15 bg-white/10 px-6 py-3 text-sm font-bold text-white hover:bg-white/15">
              {copied === 'Session object copied' ? 'Copied' : 'Copy session object'}
            </button>
          </div>
        </div>
      </Section>

      <footer className="border-t border-white/10 px-5 py-10 text-center text-sm text-slate-500 sm:px-8">
        OpenCommerce by Zolofy — universal session-of-record for agentic commerce. Demo only: no real payment or order is performed.
      </footer>
    </main>
  );
}
