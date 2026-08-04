/**
 * Quote — a first-class core object.
 *
 * A quote records what was offered, under which exact commercial contract
 * (`contract_hash`), and with what authority. Resolution succeeding is not
 * authority: the default status for assisted output is
 * `needs_merchant_review`.
 */

import type { CurrencyCode, Money } from '../money/index.ts';
import type { LineItem, NormalizedInputs } from '../resolver/types.ts';

/** Statuses that are persisted. `expired` is never one of them. */
export type QuoteStatus = 'draft' | 'needs_merchant_review' | 'issued' | 'accepted' | 'rejected';

/** What a reader sees once time is taken into account. */
export type EffectiveQuoteStatus = QuoteStatus | 'expired';

export type Quote = {
  readonly quote_id: string;
  readonly merchant_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  /** Binds the quote to the exact commercial content that produced it. */
  readonly contract_hash: string;
  readonly inputs: NormalizedInputs;
  readonly line_items: readonly LineItem[];
  readonly total: Money;
  readonly currency: CurrencyCode;
  readonly status: QuoteStatus;
  readonly created_at: string;
  readonly expires_at: string;
};

/** Statuses a merchant may still change. */
export const EDITABLE_STATUSES: readonly QuoteStatus[] = Object.freeze([
  'draft',
  'needs_merchant_review',
]);

/** Statuses that are frozen for good. */
export const IMMUTABLE_STATUSES: readonly QuoteStatus[] = Object.freeze([
  'issued',
  'accepted',
  'rejected',
]);

export function isEditableStatus(status: QuoteStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}

/* ── edits ── */

export type QuoteEdit =
  | {
      readonly type: 'set_line_item_amount';
      readonly line_id: string;
      /** Integer minor units, in the quote's currency. */
      readonly amount_minor: number;
      readonly reason?: string;
    }
  | {
      readonly type: 'remove_line_item';
      readonly line_id: string;
      readonly reason?: string;
    };

/** A single field-level change. Never merely `edited: true`. */
export type QuoteDiffEntry = {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly reason?: string;
};

export type QuoteEditOutcome = {
  readonly quote: Quote;
  readonly diff: readonly QuoteDiffEntry[];
};
