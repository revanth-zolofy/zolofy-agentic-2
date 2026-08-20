'use client';

/* ------------------------------------------------------------------ */
/*  Commerce Trace — the buyer-readable record of how this offer came  */
/*  to exist and who authorized what.                                  */
/*                                                                     */
/*  Every step is derived from durable Core events. Nothing here is    */
/*  inferred: a stage is only shown as reached when the event that     */
/*  proves it exists in the Session's append-only log.                 */
/* ------------------------------------------------------------------ */

import type { CommerceEvent, MandateRecord } from '../../../packages/opencommerce-core/src/index';

export type TraceStageKey =
  | 'intent'
  | 'requirements'
  | 'resolution'
  | 'merchant_review'
  | 'merchant_approved'
  | 'buyer_authorized'
  | 'mandate_issued'
  | 'lifecycle';

type StageDefinition = {
  readonly key: TraceStageKey;
  readonly label: string;
  /** Event types that prove this stage was reached, in preference order. */
  readonly provenBy: readonly CommerceEvent['type'][];
  readonly note: string;
};

const STAGES: readonly StageDefinition[] = Object.freeze([
  {
    key: 'intent',
    label: 'Intent',
    provenBy: ['intent_received'],
    note: 'What was asked for',
  },
  {
    key: 'requirements',
    label: 'Requirements',
    provenBy: ['inputs_updated'],
    note: 'The details the offer depends on',
  },
  {
    key: 'resolution',
    label: 'Resolution',
    provenBy: ['quote_created', 'resolution_started'],
    note: 'Priced by the merchant’s own rules',
  },
  {
    key: 'merchant_review',
    label: 'Merchant review',
    provenBy: ['merchant_review_requested'],
    note: 'Sent to the merchant to confirm',
  },
  {
    key: 'merchant_approved',
    label: 'Merchant approved',
    provenBy: ['quote_approved'],
    note: 'The merchant stands behind these terms',
  },
  {
    key: 'buyer_authorized',
    label: 'Buyer authorization',
    provenBy: ['quote_accepted'],
    note: 'These exact terms were authorized',
  },
  {
    key: 'mandate_issued',
    label: 'Mandate issued',
    provenBy: ['mandate_issued'],
    note: 'Transaction authority created',
  },
]);

/** Terminal or in-flight facts that supersede the plain "active" lifecycle. */
const LIFECYCLE_EVENTS: Readonly<Record<string, string>> = Object.freeze({
  mandate_consumed: 'Mandate used',
  mandate_expired: 'Mandate expired',
  mandate_revoked: 'Mandate revoked',
  execution_requested: 'Execution requested',
  execution_succeeded: 'Execution succeeded',
  execution_failed: 'Execution failed',
  execution_in_doubt: 'Execution in doubt',
  execution_recovered: 'Execution recovered',
});

function formatTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

type ResolvedStage = {
  readonly key: TraceStageKey;
  readonly label: string;
  readonly note: string;
  readonly reachedAt: string | null;
};

function lifecycleStage(
  events: readonly CommerceEvent[],
  mandate: MandateRecord | null,
): ResolvedStage | null {
  // The most recent lifecycle fact wins, because these are ordered facts
  // about the same Mandate rather than independent stages.
  const latest = [...events].reverse().find((event) => LIFECYCLE_EVENTS[event.type] !== undefined);
  if (latest !== undefined) {
    return {
      key: 'lifecycle',
      label: LIFECYCLE_EVENTS[latest.type] ?? latest.type,
      note: 'Current lifecycle state',
      reachedAt: latest.occurred_at,
    };
  }
  if (mandate !== null) {
    return {
      key: 'lifecycle',
      label: mandate.status === 'active' ? 'Mandate active' : `Mandate ${mandate.status}`,
      note: 'Current lifecycle state',
      reachedAt: mandate.updated_at,
    };
  }
  return null;
}

export default function CommerceTraceTimeline({
  events,
  mandate = null,
  accent = '#18181b',
}: {
  readonly events: readonly CommerceEvent[];
  readonly mandate?: MandateRecord | null;
  readonly accent?: string;
}) {
  const stages: ResolvedStage[] = STAGES.map((stage) => {
    const match = stage.provenBy
      .map((type) => events.find((event) => event.type === type))
      .find((event) => event !== undefined);
    return {
      key: stage.key,
      label: stage.label,
      note: stage.note,
      reachedAt: match?.occurred_at ?? null,
    };
  });

  const lifecycle = lifecycleStage(events, mandate);
  if (lifecycle !== null) stages.push(lifecycle);

  // Anything the Session never got to is shown as not-yet-reached rather than
  // hidden, so the buyer can see where the process actually stands.
  const failed = events.some((event) => event.type === 'resolution_failed' || event.type === 'quote_rejected');

  return (
    <section className="mt-4 rounded-xl border border-zinc-200 bg-white">
      <h2 className="border-b border-zinc-100 px-5 py-2.5 text-[12.5px] font-medium text-zinc-400">
        Commerce trace
      </h2>
      <ol className="px-5 py-4">
        {stages.map((stage, index) => {
          const reached = stage.reachedAt !== null;
          const isLast = index === stages.length - 1;
          return (
            <li key={stage.key} className="flex gap-3">
              <div className="flex flex-col items-center" aria-hidden>
                <span
                  className="mt-1 flex h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-white"
                  style={{ backgroundColor: reached ? accent : '#e4e4e7' }}
                />
                {!isLast && (
                  <span
                    className="w-px flex-1"
                    style={{ backgroundColor: reached ? accent : '#e4e4e7', opacity: reached ? 0.25 : 1 }}
                  />
                )}
              </div>
              <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-5'}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className={`text-[14px] ${reached ? 'font-medium text-zinc-900' : 'text-zinc-400'}`}>
                    {stage.label}
                  </span>
                  {reached && (
                    <span className="font-zolofy-mono text-[11.5px] tabular-nums text-zinc-400">
                      {formatTime(stage.reachedAt as string)}
                    </span>
                  )}
                </div>
                <span className={`block text-[12.5px] ${reached ? 'text-zinc-500' : 'text-zinc-300'}`}>
                  {reached ? stage.note : 'Not yet'}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      {failed && (
        <p className="border-t border-zinc-100 px-5 py-2.5 text-[12.5px] text-zinc-500">
          This request did not resolve into an offer the merchant could stand behind.
        </p>
      )}
    </section>
  );
}
