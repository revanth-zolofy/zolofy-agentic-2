/**
 * Append-only commerce events.
 *
 * Events are facts about what happened. Ids and time are injected — core
 * neither generates identifiers nor reads a clock, so an event stream is
 * fully reproducible in tests and portable across runtimes.
 *
 * `quote_approved` and `quote_accepted` are two different authorities and are
 * never interchangeable: the merchant approves (issues) an offer, and only
 * afterwards may the buyer accept it. A trace that shows `quote_accepted`
 * without a preceding `quote_approved` is a defect.
 */

export type EventType =
  | 'intent_received'
  | 'inputs_updated'
  | 'resolution_started'
  | 'resolution_failed'
  | 'quote_created'
  | 'merchant_review_requested'
  | 'quote_edited'
  | 'quote_approved'
  | 'quote_accepted'
  | 'quote_rejected'
  | 'mandate_issued'
  | 'mandate_consumed'
  | 'mandate_expired'
  | 'mandate_revoked'
  | 'execution_requested'
  | 'execution_succeeded'
  | 'execution_failed'
  | 'execution_in_doubt'
  | 'execution_recovered';

export const EVENT_TYPES: readonly EventType[] = Object.freeze([
  'intent_received',
  'inputs_updated',
  'resolution_started',
  'resolution_failed',
  'quote_created',
  'merchant_review_requested',
  'quote_edited',
  'quote_approved',
  'quote_accepted',
  'quote_rejected',
  'mandate_issued',
  'mandate_consumed',
  'mandate_expired',
  'mandate_revoked',
  'execution_requested',
  'execution_succeeded',
  'execution_failed',
  'execution_in_doubt',
  'execution_recovered',
]);

export function isEventType(value: unknown): value is EventType {
  return typeof value === 'string' && (EVENT_TYPES as readonly string[]).includes(value);
}

export type EventPayload = Readonly<Record<string, unknown>>;

export type CommerceEvent = {
  readonly event_id: string;
  readonly merchant_id: string;
  /** Optional correlation to a durable Commerce Session. */
  readonly session_id?: string;
  /** Present once a quote exists; absent for pre-quote events. */
  readonly quote_id?: string;
  /** Present for Mandate lifecycle events. */
  readonly mandate_id?: string;
  readonly type: EventType;
  readonly payload: EventPayload;
  readonly occurred_at: string;
  /**
   * Mandatory. Two appends carrying the same key are the same append —
   * the second is a no-op, not a duplicate row.
   */
  readonly idempotency_key: string;
};
