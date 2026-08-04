/**
 * Quote lifecycle: derived expiry and guarded status transitions.
 *
 * Expiry is never persisted and never scheduled — it is computed at read
 * time from the caller's `now`. A quote that was accepted or rejected keeps
 * that outcome forever; time cannot undo a decision.
 */

import { QuoteMutationError } from './errors.ts';
import { IMMUTABLE_STATUSES, isEditableStatus, type EffectiveQuoteStatus, type Quote, type QuoteStatus } from './types.ts';

/** Statuses that can lapse. `accepted` and `rejected` are deliberately absent. */
export const EXPIRABLE_STATUSES: readonly QuoteStatus[] = Object.freeze([
  'draft',
  'needs_merchant_review',
  'issued',
]);

/**
 * The status a reader should act on at instant `now`.
 * Persisted status is never mutated by this function.
 */
export function effectiveQuoteStatus(quote: Quote, now: number): EffectiveQuoteStatus {
  if (!EXPIRABLE_STATUSES.includes(quote.status)) return quote.status;
  const expiresAt = Date.parse(quote.expires_at);
  if (!Number.isFinite(expiresAt)) return quote.status;
  return now >= expiresAt ? 'expired' : quote.status;
}

export function isExpired(quote: Quote, now: number): boolean {
  return effectiveQuoteStatus(quote, now) === 'expired';
}

/**
 * The structural guard. Every mutation path calls this first, so a future
 * caller cannot edit an issued, accepted or rejected quote by accident.
 */
export function assertEditable(quote: Quote): void {
  if (!isEditableStatus(quote.status)) {
    throw new QuoteMutationError(
      'QUOTE_IMMUTABLE',
      `A quote with status "${quote.status}" is immutable`,
      quote.status,
    );
  }
}

export function isImmutable(quote: Quote): boolean {
  return IMMUTABLE_STATUSES.includes(quote.status);
}

/** Permitted transitions. Everything else throws. No supersession in PR2. */
const TRANSITIONS: Readonly<Record<QuoteStatus, readonly QuoteStatus[]>> = Object.freeze({
  draft: Object.freeze(['needs_merchant_review', 'issued', 'rejected'] as QuoteStatus[]),
  needs_merchant_review: Object.freeze(['issued', 'rejected'] as QuoteStatus[]),
  issued: Object.freeze(['accepted', 'rejected'] as QuoteStatus[]),
  accepted: Object.freeze([] as QuoteStatus[]),
  rejected: Object.freeze([] as QuoteStatus[]),
});

export function canTransition(from: QuoteStatus, to: QuoteStatus): boolean {
  return (TRANSITIONS[from] ?? []).includes(to);
}

export function transitionQuote(quote: Quote, to: QuoteStatus): Quote {
  if (!canTransition(quote.status, to)) {
    throw new QuoteMutationError(
      'INVALID_STATUS_TRANSITION',
      `Cannot move a quote from "${quote.status}" to "${to}"`,
      quote.status,
    );
  }
  return Object.freeze({ ...quote, status: to });
}

/** Merchant grants authority: the quote becomes an offer the buyer may act on. */
export function issueQuote(quote: Quote): Quote {
  return transitionQuote(quote, 'issued');
}

/** Buyer accepts an issued quote. */
export function acceptQuote(quote: Quote): Quote {
  return transitionQuote(quote, 'accepted');
}

export function rejectQuote(quote: Quote): Quote {
  return transitionQuote(quote, 'rejected');
}
