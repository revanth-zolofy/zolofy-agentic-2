/* ------------------------------------------------------------------ */
/*  Stage 04 — execution.                                              */
/*                                                                     */
/*  Strictly read-only. There is no execute control here and no admin  */
/*  action: what a visitor sees is the transition that already         */
/*  happened, read back from the recorded events and the execution     */
/*  attempt Core stored. The adapter really is the mock adapter, and   */
/*  the page says so rather than implying a payment moved.             */
/* ------------------------------------------------------------------ */

import { AUTHORITY_TONE, EVENT_META } from '../_lib/authorities';
import { clock } from '../_lib/format';
import type { SafeRecordedSession } from '../_lib/projection';
import Stage from './stage';

/** The transition itself: authority standing, spent, and the outcome. */
const SEQUENCE = ['mandate_issued', 'execution_requested', 'mandate_consumed', 'execution_succeeded'] as const;

export default function ExecutionStage({ session }: { readonly session: SafeRecordedSession }) {
  const steps = SEQUENCE.map((type) => ({
    type,
    meta: EVENT_META[type],
    at: session.events.find((event) => event.type === type)?.occurredAt ?? null,
  })).filter((step) => step.at !== null);

  const execution = session.execution;

  return (
    <Stage
      id="execution"
      n="04"
      eyebrow="Execution"
      kind="recorded"
      title="Then, and only then, it executes."
    >
      <p className="wt-body mt-7 max-w-[56ch]">
        Execution is a separate act with its own record. It consumes the Mandate, which is what
        makes the authority single-use: the same authorization cannot be spent twice.
      </p>

      <div className="wt-panel mt-8 max-w-[38rem] overflow-hidden">
        <div className="wt-panel-head">
          <span>Recorded transition</span>
          <span className="wt-mono normal-case tracking-normal">
            adapter {execution?.adapterId ?? '—'}
          </span>
        </div>

        <ol className="list-none p-5 sm:p-6">
          {steps.map((step) => (
            <li
              key={step.type}
              className="wt-step"
              style={{ ['--wt-tone' as string]: AUTHORITY_TONE[step.meta.authority] }}
            >
              <span className="wt-step__rail" aria-hidden>
                <span className="wt-step__pip" />
              </span>
              <span className="wt-step__body">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-[14px] font-medium tracking-[-0.012em] text-[color:var(--wt-text)]">
                    {step.meta.label}
                  </span>
                  <span className="wt-mono shrink-0 text-[11px] text-[color:var(--wt-text-4)]">
                    {clock(step.at as string)}
                  </span>
                </span>
                <span className="mt-0.5 block text-[12px] leading-relaxed text-[color:var(--wt-text-3)]">
                  {step.meta.note}
                </span>
              </span>
            </li>
          ))}
        </ol>

        {execution !== null && (
          <dl className="border-t border-[color:var(--wt-border)]">
            <div className="wt-kv">
              <dt>Execution state</dt>
              <dd
                className="wt-mono truncate"
                style={{ color: AUTHORITY_TONE.execution }}
              >
                {execution.state.replace(/_/g, ' ')}
              </dd>
            </div>
            <div className="wt-kv">
              <dt>Execution adapter</dt>
              <dd className="wt-mono truncate">{execution.adapterId}</dd>
            </div>
            <div className="wt-kv">
              <dt>Provider reference</dt>
              <dd className="wt-mono truncate">{execution.providerReference ?? '—'}</dd>
            </div>
            <div className="wt-kv">
              <dt>Mandate</dt>
              <dd className="wt-mono truncate" style={{ color: AUTHORITY_TONE.mandate }}>
                {session.mandate?.status ?? '—'}
              </dd>
            </div>
          </dl>
        )}

        <p className="border-t border-[color:var(--wt-border)] px-[18px] py-3.5 text-[12px] leading-relaxed text-[color:var(--wt-text-4)]">
          Mock execution &mdash; no real payment. The adapter records a downstream outcome so the
          lifecycle can be demonstrated end to end; no processor, wallet or bank was contacted.
        </p>
      </div>
    </Stage>
  );
}
