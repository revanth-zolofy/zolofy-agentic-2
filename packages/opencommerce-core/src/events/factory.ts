/**
 * Event construction. Pure: every varying input is injected.
 */

import { structuralScan } from '../contract/validate.ts';
import { ContractValidationError, issue } from '../errors.ts';
import { isEventType, type CommerceEvent, type EventPayload, type EventType } from './types.ts';

/**
 * Events that describe something happening to a specific Mandate. All of them
 * must carry the full mandate/session/quote correlation so a trace can be
 * reconstructed without joining back through the Mandate table.
 */
const MANDATE_LIFECYCLE_TYPES: readonly EventType[] = Object.freeze([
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

export type CreateEventOptions = {
  readonly eventId: string;
  readonly merchantId: string;
  readonly sessionId?: string;
  readonly quoteId?: string;
  readonly mandateId?: string;
  readonly type: EventType;
  readonly payload?: EventPayload;
  /** Milliseconds since the Unix epoch, supplied by the caller. */
  readonly now: number;
  readonly idempotencyKey: string;
};

function requireNonEmpty(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractValidationError([
      issue('UNEXPECTED_TYPE', `/${field}`, `${field} must be a non-empty string`),
    ]);
  }
}

export function createEvent(options: CreateEventOptions): CommerceEvent {
  requireNonEmpty(options.eventId, 'event_id');
  requireNonEmpty(options.merchantId, 'merchant_id');
  requireNonEmpty(options.idempotencyKey, 'idempotency_key');
  if (options.sessionId !== undefined) requireNonEmpty(options.sessionId, 'session_id');
  if (options.quoteId !== undefined) requireNonEmpty(options.quoteId, 'quote_id');
  if (options.mandateId !== undefined) requireNonEmpty(options.mandateId, 'mandate_id');

  if (!isEventType(options.type)) {
    throw new ContractValidationError([
      issue('UNEXPECTED_TYPE', '/type', `Unknown event type "${String(options.type)}"`),
    ]);
  }

  const mandateLifecycle = MANDATE_LIFECYCLE_TYPES.includes(options.type);
  if (mandateLifecycle) {
    if (options.mandateId === undefined || options.sessionId === undefined || options.quoteId === undefined) {
      throw new ContractValidationError([
        issue('UNEXPECTED_TYPE', '/mandate_id', 'Mandate-correlated events require mandate_id, session_id, and quote_id'),
      ]);
    }
  } else if (options.mandateId !== undefined) {
    throw new ContractValidationError([
      issue('UNEXPECTED_TYPE', '/mandate_id', 'Only Mandate-correlated events may carry mandate_id'),
    ]);
  }

  if (typeof options.now !== 'number' || !Number.isInteger(options.now) || options.now < 0) {
    throw new ContractValidationError([
      issue('UNEXPECTED_TYPE', '/occurred_at', 'now must be a non-negative integer of milliseconds'),
    ]);
  }

  const payload = options.payload ?? {};
  // Same hostile-shape rules as contracts: no prototype pollution, bounded
  // depth and size, integers only.
  const issues = structuralScan(payload);
  if (issues.length > 0) throw new ContractValidationError(issues);

  return Object.freeze({
    event_id: options.eventId,
    merchant_id: options.merchantId,
    ...(options.sessionId === undefined ? {} : { session_id: options.sessionId }),
    ...(options.quoteId === undefined ? {} : { quote_id: options.quoteId }),
    ...(options.mandateId === undefined ? {} : { mandate_id: options.mandateId }),
    type: options.type,
    payload,
    occurred_at: new Date(options.now).toISOString(),
    idempotency_key: options.idempotencyKey,
  });
}
