/**
 * Event construction. Pure: every varying input is injected.
 */

import { structuralScan } from '../contract/validate.ts';
import { ContractValidationError, issue } from '../errors.ts';
import { isEventType, type CommerceEvent, type EventPayload, type EventType } from './types.ts';

export type CreateEventOptions = {
  readonly eventId: string;
  readonly merchantId: string;
  readonly quoteId?: string;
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

  if (!isEventType(options.type)) {
    throw new ContractValidationError([
      issue('UNEXPECTED_TYPE', '/type', `Unknown event type "${String(options.type)}"`),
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
    ...(options.quoteId === undefined ? {} : { quote_id: options.quoteId }),
    type: options.type,
    payload,
    occurred_at: new Date(options.now).toISOString(),
    idempotency_key: options.idempotencyKey,
  });
}
