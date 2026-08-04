/**
 * Quote factory — where time enters, once, explicitly.
 *
 * The resolver returns `ttl_seconds` and nothing time-shaped. The factory
 * receives an injected `now` and an injected `quoteId`; it generates
 * neither. `created_at` and `expires_at` are derived from those two inputs,
 * so the same result + same now + same id always yields the same quote.
 */

import { sumMoney } from '../money/index.ts';
import type { CommercialResult } from '../resolver/types.ts';
import { QuoteMutationError } from './errors.ts';
import type { Quote, QuoteStatus } from './types.ts';

export type CreateQuoteOptions = {
  /** Injected from outside deterministic resolution. Never generated here. */
  readonly quoteId: string;
  /** Milliseconds since the Unix epoch, supplied by the caller. */
  readonly now: number;
  /**
   * Defaults to `needs_merchant_review`: assisted output is never
   * automatically authoritative just because resolution succeeded.
   */
  readonly status?: QuoteStatus;
};

const DEFAULT_ASSISTED_STATUS: QuoteStatus = 'needs_merchant_review';

function assertQuoteId(quoteId: string): void {
  if (typeof quoteId !== 'string' || quoteId.length === 0) {
    throw new QuoteMutationError('INVALID_QUOTE_ID', 'quoteId must be a non-empty string');
  }
}

function assertClock(now: number): void {
  if (typeof now !== 'number' || !Number.isFinite(now) || !Number.isInteger(now) || now < 0) {
    throw new QuoteMutationError(
      'INVALID_CLOCK',
      'now must be a non-negative integer of milliseconds since the epoch',
    );
  }
}

export function createQuote(result: CommercialResult, options: CreateQuoteOptions): Quote {
  assertQuoteId(options.quoteId);
  assertClock(options.now);

  if (result.line_items.length === 0) {
    throw new QuoteMutationError('EMPTY_QUOTE', 'A quote requires at least one line item');
  }

  // Re-derive rather than trust: sum(line items) === total, always.
  const derived = sumMoney(result.currency, result.line_items.map((line) => line.amount));
  if (derived.amount_minor !== result.total.amount_minor) {
    throw new QuoteMutationError(
      'TOTAL_NOT_DERIVED',
      'Commercial result total does not equal the sum of its line items',
    );
  }

  const expiresAtMs = options.now + result.ttl_seconds * 1_000;

  return Object.freeze({
    quote_id: options.quoteId,
    merchant_id: result.merchant_id,
    contract_id: result.contract_id,
    contract_version: result.contract_version,
    contract_hash: result.contract_hash,
    inputs: result.inputs,
    line_items: Object.freeze([...result.line_items]),
    total: derived,
    currency: result.currency,
    status: options.status ?? DEFAULT_ASSISTED_STATUS,
    created_at: new Date(options.now).toISOString(),
    expires_at: new Date(expiresAtMs).toISOString(),
  });
}

export { DEFAULT_ASSISTED_STATUS };
