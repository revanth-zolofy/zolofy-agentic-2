const REQUEST =
  'We need a private jet from Dubai to Los Angeles next Friday evening for 5 passengers. We have several large bags and can leave within two hours of 6 PM.';

const REQUIREMENTS = [
  ['Passengers', '5'],
  ['Departure', 'Friday · around 6 PM'],
  ['Flexibility', '±2 hours'],
  ['Aircraft', 'Long-range required'],
  ['Baggage', 'Several large bags captured'],
] as const;

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
      {children}
    </p>
  );
}

export default function ResolutionPreview() {
  return (
    <div className="grid overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-200 lg:grid-cols-2">
      <article className="bg-white p-6 sm:p-8 lg:min-h-[430px] lg:p-10">
        <SectionLabel>What the customer asks</SectionLabel>
        <div className="mt-12 max-w-lg sm:mt-16 lg:mt-20">
          <span className="block text-[40px] font-medium leading-none tracking-[-0.04em] text-zinc-200" aria-hidden="true">
            “
          </span>
          <blockquote className="mt-1 text-[21px] leading-[1.48] tracking-[-0.025em] text-zinc-800 sm:text-[23px]">
            {REQUEST}
          </blockquote>
        </div>
        <p className="mt-10 text-[13px] text-zinc-400">Natural language, not another quote form.</p>
      </article>

      <article className="bg-zinc-50 p-6 sm:p-8 lg:min-h-[430px] lg:p-10">
        <SectionLabel>What Zolofy prepares</SectionLabel>

        <div className="mt-8 flex items-center gap-3 border-b border-zinc-200 pb-6 sm:mt-10">
          <div>
            <p className="text-[11px] uppercase tracking-[0.1em] text-zinc-400">From</p>
            <p className="mt-1 text-[20px] font-semibold tracking-[-0.03em] text-zinc-950">Dubai</p>
          </div>
          <span className="h-px flex-1 bg-zinc-300" aria-hidden="true" />
          <span className="text-zinc-400" aria-hidden="true">→</span>
          <span className="h-px flex-1 bg-zinc-300" aria-hidden="true" />
          <div className="text-right">
            <p className="text-[11px] uppercase tracking-[0.1em] text-zinc-400">To</p>
            <p className="mt-1 text-[20px] font-semibold tracking-[-0.03em] text-zinc-950">Los Angeles</p>
          </div>
        </div>

        <dl className="divide-y divide-zinc-200">
          {REQUIREMENTS.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[106px_1fr] gap-4 py-3 text-[13.5px] sm:grid-cols-[126px_1fr]">
              <dt className="text-zinc-500">{label}</dt>
              <dd className="font-medium text-zinc-900">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 flex flex-col gap-2 border-t border-zinc-300 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-[0.1em] text-zinc-400">Commercial status</p>
            <p className="mt-1 text-[14px] text-zinc-500">Merchant review needed before pricing.</p>
          </div>
          <span className="w-fit rounded-full bg-amber-100 px-3 py-1.5 text-[12px] font-semibold text-amber-800">
            Approval required
          </span>
        </div>
      </article>
    </div>
  );
}
