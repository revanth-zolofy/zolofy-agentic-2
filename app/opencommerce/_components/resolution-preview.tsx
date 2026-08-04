/* ------------------------------------------------------------------ */
/*  Illustrative resolution trace shown beside the onboarding hero.    */
/*                                                                     */
/*  Demonstrates the runtime, end to end:                              */
/*    website → Commerce Contract → buyer intent → constraints         */
/*    resolved → exact offer → E-SKU → merchant checkout handoff.      */
/*                                                                     */
/*  Pure presentation, driven by the configuration below. Not a real   */
/*  merchant and not connected to any contract.                        */
/* ------------------------------------------------------------------ */

const TRACE = {
  source: 'riverside-kayaks.com',
  contract: {
    label: 'Commerce Contract',
    detail: '14 offerings · 6 pricing rules · 3 policies',
  },
  intent: {
    via: 'via AI agent',
    text: 'Two of us, Saturday afternoon, under $150.',
  },
  constraints: [
    ['Party of 2', 'within max 6'],
    ['Saturday 14:00', 'guide available'],
    ['Water 16°C', 'wetsuit required by policy'],
  ],
  offer: {
    lines: [
      { label: 'Guided river tour', detail: '2 × $55', amount: '$110' },
      { label: 'Wetsuit hire', detail: '2 × $12', amount: '$24' },
    ],
    total: '$134',
  },
  esku: { id: 'esku_7f3a91c4', note: 'priced, rules applied, valid 15 min' },
  handoff: { target: 'merchant checkout', trace: 'trc_9b21f0' },
} as const;

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">{children}</p>
  );
}

export default function ResolutionPreview() {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white">
      {/* source → contract */}
      <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5">
        <span className="text-[12px] text-zinc-500">{TRACE.source}</span>
        <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-500">
          Example
        </span>
      </div>

      <div className="border-b border-zinc-100 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[12.5px] font-medium text-zinc-900">{TRACE.contract.label}</span>
          <span className="text-[10.5px] font-medium text-emerald-700">compiled</span>
        </div>
        <p className="mt-0.5 text-[11.5px] text-zinc-500">{TRACE.contract.detail}</p>
      </div>

      {/* buyer intent */}
      <div className="border-b border-zinc-100 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <Kicker>Buyer intent</Kicker>
          <span className="text-[10.5px] text-zinc-400">{TRACE.intent.via}</span>
        </div>
        <p className="mt-1.5 rounded-md bg-zinc-50 px-3 py-2 text-[12.5px] leading-relaxed text-zinc-700">
          {TRACE.intent.text}
        </p>
      </div>

      {/* constraints */}
      <div className="border-b border-zinc-100 px-4 py-3">
        <Kicker>Constraints resolved</Kicker>
        <ul className="mt-1.5 space-y-1">
          {TRACE.constraints.map(([left, right]) => (
            <li key={left} className="flex items-baseline justify-between gap-3 text-[11.5px]">
              <span className="flex items-baseline gap-2 text-zinc-700">
                <span className="translate-y-[-1px] text-[9px] text-emerald-600">●</span>
                {left}
              </span>
              <span className="shrink-0 text-zinc-400">{right}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* exact offer */}
      <div className="border-b border-zinc-100 px-4 py-3">
        <Kicker>Exact offer</Kicker>
        <div className="mt-1.5 space-y-1">
          {TRACE.offer.lines.map((l) => (
            <div key={l.label} className="flex items-baseline justify-between gap-3 text-[12px]">
              <span className="min-w-0 truncate text-zinc-700">
                {l.label} <span className="text-zinc-400">{l.detail}</span>
              </span>
              <span className="shrink-0 tabular-nums text-zinc-900">{l.amount}</span>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 border-t border-zinc-100 pt-1.5 text-[12.5px]">
            <span className="font-medium text-zinc-900">Total</span>
            <span className="font-medium tabular-nums text-zinc-900">{TRACE.offer.total}</span>
          </div>
        </div>
      </div>

      {/* E-SKU */}
      <div className="border-b border-zinc-100 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <Kicker>E-SKU issued</Kicker>
          <code className="text-[11px] text-zinc-900">{TRACE.esku.id}</code>
        </div>
        <p className="mt-1 text-[11px] text-zinc-400">{TRACE.esku.note}</p>
      </div>

      {/* handoff */}
      <div className="flex items-baseline justify-between gap-3 px-4 py-3">
        <span className="text-[12px] text-zinc-700">
          <span className="text-zinc-400">→</span> Handed off to {TRACE.handoff.target}
        </span>
        <code className="shrink-0 text-[10.5px] text-zinc-400">{TRACE.handoff.trace}</code>
      </div>
    </div>
  );
}
