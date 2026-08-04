/**
 * Quote persistence port — interface only, no implementation in core.
 *
 * Tenant isolation is structural: `merchantId` is the first argument of
 * every method, so a cross-tenant read cannot be expressed by forgetting a
 * filter. `getQuote(quoteId)` does not exist.
 */

import type { Quote, QuoteStatus } from '../quote/types.ts';
import type { MerchantId } from './contract-repository.ts';

export type QuoteId = string;

export type QuoteSummary = {
  readonly quote_id: QuoteId;
  readonly merchant_id: MerchantId;
  readonly contract_hash: string;
  readonly status: QuoteStatus;
  readonly created_at: string;
  readonly expires_at: string;
};

export interface QuoteRepository {
  getQuote(merchantId: MerchantId, quoteId: QuoteId): Promise<Quote | null>;

  listQuotes(merchantId: MerchantId): Promise<readonly QuoteSummary[]>;

  /**
   * Implementations MUST refuse to overwrite a quote whose stored status is
   * immutable; the in-core guards cannot police a datastore on their own.
   */
  putQuote(merchantId: MerchantId, quote: Quote): Promise<void>;
}
