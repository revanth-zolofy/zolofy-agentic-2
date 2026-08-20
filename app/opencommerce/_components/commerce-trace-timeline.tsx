'use client';

/* ------------------------------------------------------------------ */
/*  Commerce Trace — the ordered evidence trail for a Commerce         */
/*  Session, from intent through mandate lifecycle and execution.      */
/*                                                                     */
/*  Every node with a timestamp is a durable Core event. Nothing is    */
/*  inferred: a stage is shown as reached only when the event proving  */
/*  it exists in the Session's append-only log. The single derived     */
/*  node is the trailing "current state", which reads the Mandate      */
/*  record and is labelled as state rather than as an event.           */
/*                                                                     */
/*  This is an evidence trail, not a ledger: it records what happened  */
/*  and in what order, and it does not settle anything by itself.      */
/*                                                                     */
/*  Authorities are kept visually distinct, because they are different */
/*  facts: the merchant approving terms, the buyer authorizing those   */
/*  exact terms, the mandate that authority produced, an execution     */
/*  attempt, and an execution outcome are never interchangeable.       */
/* ------------------------------------------------------------------ */

import type { CommerceEvent, MandateRecord } from '../../../packages/opencommerce-core/src/index';

type Authority = 'resolution' | 'merchant' | 'buyer' | 'mandate' | 'execution';

const AUTHORITY_LABEL: Readonly<Record<Authority, string>> = Object.freeze({
  resolution: 'Resolution',
  merchant: 'Merchant authority',
  buyer: 'Buyer authority',
  mandate: 'Mandate authority',
  execution: 'Execution',
});

const AUTHORITY_COLOR: Readonly<Record<Authority, string>> = Object.freeze({
  resolution: '#a1a1aa',
  merchant: '#0369a1',
  buyer: '#15803d',
  mandate: '#18181b',
  execution: '#a16207',
});

/** The ordered spine every Session walks, each proven by exactly one event. */
const SPINE: readonly {
  readonly type: CommerceEvent['type'];
  readonly label: string;
  readonly note: string;
  readonly authority: Authority;
}[] = Object.freeze([
  { type: 'intent_received', label: 'Intent received', note: 'What was asked for', authority: 'resolution' },
  { type: 'inputs_updated', label: 'Requirements structured', note: 'The details the offer depends on', authority: 'resolution' },
  { type: 'resolution_started', label: 'Resolution started', note: 'Priced by the merchant’s own rules', authority: 'resolution' },
  { type: 'quote_created', label: 'Quote created', note: 'An exact, contract-bound offer', authority: 'resolution' },
  { type: 'merchant_review_requested', label: 'Merchant review requested', note: 'Sent to the merchant to confirm', authority: 'merchant' },
  { type: 'quote_approved', label: 'Merchant approved', note: 'The merchant stands behind these terms', authority: 'merchant' },
  { type: 'quote_accepted', label: 'Buyer authorized', note: 'These exact terms were authorized', authority: 'buyer' },
  { type: 'mandate_issued', label: 'Mandate issued', note: 'Transaction authority created', authority: 'mandate' },
]);

/**
 * Events that can occur repeatedly or conditionally after a Mandate exists.
 * These are rendered in the order they actually happened rather than as fixed
 * stages, so a retry or a reconciliation shows as the separate fact it is.
 */
const TAIL: Readonly<Record<string, { readonly label: string; readonly note: string; readonly authority: Authority }>> =
  Object.freeze({
    execution_requested: { label: 'Execution attempted', note: 'Dispatched to the execution adapter', authority: 'execution' },
    execution_succeeded: { label: 'Execution succeeded', note: 'The downstream effect was confirmed', authority: 'execution' },
    execution_failed: { label: 'Execution failed', note: 'Definitely refused downstream', authority: 'execution' },
    execution_in_doubt: { label: 'Execution in doubt', note: 'Outcome unconfirmed; awaiting reconciliation', authority: 'execution' },
    execution_recovered: { label: 'Execution recovered', note: 'Reconciliation resolved the ambiguity', authority: 'execution' },
    mandate_consumed: { label: 'Mandate consumed', note: 'Authority spent; it cannot be used again', authority: 'mandate' },
    mandate_expired: { label: 'Mandate expired', note: 'Authority lapsed before it was used', authority: 'mandate' },
    mandate_revoked: { label: 'Mandate revoked', note: 'Authority withdrawn', authority: 'mandate' },
  });

const UNRESOLVED: Readonly<Record<string, { readonly label: string; readonly note: string }>> = Object.freeze({
  resolution_failed: { label: 'Resolution failed', note: 'No offer could be produced' },
  quote_rejected: { label: 'Offer rejected', note: 'The merchant withdrew this offer' },
});

function formatTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

type Node = {
  readonly key: string;
  readonly label: string;
  readonly note: string;
  readonly authority: Authority;
  readonly at: string | null;
  /** True for the trailing derived state node, which is not an event. */
  readonly derived?: boolean;
  readonly detail?: string;
};

function payloadDetail(event: CommerceEvent): string | undefined {
  const payload = event.payload as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof payload.adapter_id === 'string') parts.push(`adapter ${payload.adapter_id}`);
  if (typeof payload.provider_reference === 'string') parts.push(payload.provider_reference);
  if (typeof payload.failure_code === 'string') parts.push(payload.failure_code);
  return parts.length === 0 ? undefined : parts.join(' · ');
}

/**
 * A Mandate's status as a reader should act on it.
 *
 * Expiry in Core is derived, never scheduled: a Mandate whose TTL has passed
 * stays `active` in storage until some operation lazily expires it. Showing
 * that as "active" would tell a buyer they hold usable authority when they do
 * not, so the lapse is surfaced here from the record's own expires_at.
 */
export function effectiveMandateStatus(
  mandate: MandateRecord,
  now: number,
): 'active' | 'lapsed' | 'consumed' | 'expired' | 'revoked' {
  if (mandate.status !== 'active') return mandate.status;
  return now >= Date.parse(mandate.body.expires_at) ? 'lapsed' : 'active';
}

const MANDATE_STATE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  active: 'Mandate active',
  lapsed: 'Mandate lapsed',
  consumed: 'Mandate consumed',
  expired: 'Mandate expired',
  revoked: 'Mandate revoked',
});

const MANDATE_STATE_NOTE: Readonly<Record<string, string>> = Object.freeze({
  active: 'Authority stands and has not been used',
  lapsed: 'Authority passed its expiry unused and is no longer usable',
  consumed: 'Authority spent; it cannot be used again',
  expired: 'Authority lapsed before it was used',
  revoked: 'Authority withdrawn',
});

export function buildTraceNodes(
  events: readonly CommerceEvent[],
  mandate: MandateRecord | null,
  now: number = Date.now(),
): readonly Node[] {
  const nodes: Node[] = SPINE.map((stage) => {
    const match = events.find((event) => event.type === stage.type);
    return {
      key: stage.type,
      label: stage.label,
      note: stage.note,
      authority: stage.authority,
      at: match?.occurred_at ?? null,
    };
  });

  // Anything that ended the Session early is appended where it happened.
  for (const [index, event] of events.entries()) {
    const unresolved = UNRESOLVED[event.type];
    if (unresolved !== undefined) {
      nodes.push({
        key: `${event.type}:${index}`,
        label: unresolved.label,
        note: unresolved.note,
        authority: 'resolution',
        at: event.occurred_at,
      });
    }
  }

  const mandateIssued = nodes.find((node) => node.key === 'mandate_issued')?.at !== null;

  // Post-mandate facts, in the order they actually occurred.
  const tail = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => TAIL[event.type] !== undefined);

  for (const { event, index } of tail) {
    const stage = TAIL[event.type]!;
    nodes.push({
      key: `${event.type}:${index}`,
      label: stage.label,
      note: stage.note,
      authority: stage.authority,
      at: event.occurred_at,
      ...(payloadDetail(event) === undefined ? {} : { detail: payloadDetail(event) }),
    });
  }

  // Authorization is not execution. When a Mandate exists but nothing was ever
  // dispatched, say so explicitly rather than letting the trail trail off.
  const attempted = tail.some(({ event }) => event.type.startsWith('execution_'));
  if (mandateIssued && !attempted) {
    nodes.push({
      key: 'execution_none',
      label: 'Execution not attempted',
      note: 'Authorization is not execution; nothing has been dispatched',
      authority: 'execution',
      at: null,
    });
  }

  // The one derived node: the Mandate's current state, read from the record.
  //
  // It is only added when it says something the trail does not already prove.
  // A terminal Mandate event IS the current state, so repeating it would be
  // noise rather than evidence.
  if (mandate !== null) {
    const terminalRecorded = events.some((event) =>
      event.type === 'mandate_consumed' || event.type === 'mandate_expired' || event.type === 'mandate_revoked');
    const effective = effectiveMandateStatus(mandate, now);
    if (!terminalRecorded) {
      // Every status gets its own label. Defaulting anything non-active to
      // "active" would present spent or withdrawn authority as usable, which
      // is the one thing this node must never do.
      nodes.push({
        key: 'lifecycle',
        label: MANDATE_STATE_LABEL[effective],
        note: MANDATE_STATE_NOTE[effective],
        authority: 'mandate',
        at: mandate.updated_at,
        derived: true,
      });
    }
  }

  return nodes;
}

export default function CommerceTraceTimeline({
  events,
  mandate = null,
  now,
}: {
  readonly events: readonly CommerceEvent[];
  readonly mandate?: MandateRecord | null;
  readonly now?: number;
}) {
  const nodes = buildTraceNodes(events, mandate, now);

  return (
    <section className="mt-4 rounded-xl border border-zinc-200 bg-white">
      <div className="flex items-baseline justify-between gap-3 border-b border-zinc-100 px-5 py-2.5">
        <h2 className="text-[12.5px] font-medium text-zinc-400">Commerce trace</h2>
        <span className="text-[11px] text-zinc-300">ordered evidence trail</span>
      </div>
      <ol className="px-5 py-4">
        {nodes.map((node, index) => {
          const reached = node.at !== null;
          const isLast = index === nodes.length - 1;
          const color = reached ? AUTHORITY_COLOR[node.authority] : '#e4e4e7';
          return (
            <li key={node.key} className="flex gap-3">
              <div className="flex flex-col items-center" aria-hidden>
                <span
                  className={`mt-1 flex h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-white ${node.derived === true ? 'ring-2' : ''}`}
                  style={
                    node.derived === true
                      ? { backgroundColor: 'white', boxShadow: `inset 0 0 0 2px ${color}` }
                      : { backgroundColor: color }
                  }
                />
                {!isLast && (
                  <span
                    className="w-px flex-1"
                    style={{ backgroundColor: color, opacity: reached ? 0.25 : 1 }}
                  />
                )}
              </div>
              <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-5'}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className={`text-[14px] ${reached ? 'font-medium text-zinc-900' : 'text-zinc-400'}`}>
                    {node.label}
                  </span>
                  {reached && (
                    <span className="font-zolofy-mono text-[11.5px] tabular-nums text-zinc-400">
                      {formatTime(node.at as string)}
                    </span>
                  )}
                </div>
                <span
                  className="mt-0.5 block text-[10.5px] font-medium uppercase tracking-[0.08em]"
                  style={{ color: reached ? color : '#d4d4d8' }}
                >
                  {AUTHORITY_LABEL[node.authority]}
                  {node.derived === true ? ' · current state' : ''}
                </span>
                <span className={`block text-[12.5px] ${reached ? 'text-zinc-500' : 'text-zinc-300'}`}>
                  {reached ? node.note : 'Not yet'}
                </span>
                {node.detail !== undefined && (
                  <span className="block font-zolofy-mono text-[11px] text-zinc-400">{node.detail}</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
