/**
 * TEST-ONLY repository implementations.
 *
 * These exist to prove the port semantics (tenant scoping, idempotent
 * append, immutability on write). They are not part of core and must never
 * be imported from src/.
 */

import type { CommerceEvent } from '../../src/events/types.ts';
import type { AppendResult } from '../../src/ports/event-repository.ts';
import type { EventRepository } from '../../src/ports/event-repository.ts';
import type { QuoteRepository, QuoteSummary } from '../../src/ports/quote-repository.ts';
import { IMMUTABLE_STATUSES, type Quote } from '../../src/quote/types.ts';

export class InMemoryEventRepository implements EventRepository {
  /** merchantId -> events, in append order. */
  private readonly byMerchant = new Map<string, CommerceEvent[]>();
  /** merchantId -> idempotencyKey -> event. */
  private readonly byKey = new Map<string, Map<string, CommerceEvent>>();

  async appendEvent(
    merchantId: string,
    event: CommerceEvent,
    idempotencyKey: string,
  ): Promise<AppendResult> {
    if (typeof merchantId !== 'string' || merchantId.length === 0) {
      throw new Error('merchantId is required');
    }
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
      throw new Error('idempotencyKey is required');
    }
    if (event.merchant_id !== merchantId) {
      throw new Error('Event does not belong to this merchant');
    }

    const keys = this.byKey.get(merchantId) ?? new Map<string, CommerceEvent>();
    const existing = keys.get(idempotencyKey);
    if (existing !== undefined) return { appended: false, event: existing };

    const events = this.byMerchant.get(merchantId) ?? [];
    events.push(event);
    this.byMerchant.set(merchantId, events);
    keys.set(idempotencyKey, event);
    this.byKey.set(merchantId, keys);
    return { appended: true, event };
  }

  async listEvents(merchantId: string, quoteId?: string): Promise<readonly CommerceEvent[]> {
    const events = this.byMerchant.get(merchantId) ?? [];
    return quoteId === undefined ? [...events] : events.filter((e) => e.quote_id === quoteId);
  }
}

export class InMemoryQuoteRepository implements QuoteRepository {
  private readonly byMerchant = new Map<string, Map<string, Quote>>();

  async getQuote(merchantId: string, quoteId: string): Promise<Quote | null> {
    return this.byMerchant.get(merchantId)?.get(quoteId) ?? null;
  }

  async listQuotes(merchantId: string): Promise<readonly QuoteSummary[]> {
    const quotes = [...(this.byMerchant.get(merchantId)?.values() ?? [])];
    return quotes.map((quote) => ({
      quote_id: quote.quote_id,
      merchant_id: quote.merchant_id,
      contract_hash: quote.contract_hash,
      status: quote.status,
      created_at: quote.created_at,
      expires_at: quote.expires_at,
    }));
  }

  async putQuote(merchantId: string, quote: Quote): Promise<void> {
    if (quote.merchant_id !== merchantId) {
      throw new Error('Quote does not belong to this merchant');
    }
    const quotes = this.byMerchant.get(merchantId) ?? new Map<string, Quote>();
    const stored = quotes.get(quote.quote_id);
    if (stored !== undefined && IMMUTABLE_STATUSES.includes(stored.status)) {
      throw new Error(`Stored quote ${quote.quote_id} is immutable (${stored.status})`);
    }
    quotes.set(quote.quote_id, quote);
    this.byMerchant.set(merchantId, quotes);
  }
}
