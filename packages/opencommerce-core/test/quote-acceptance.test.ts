/**
 * Buyer acceptance of a merchant-issued Quote.
 *
 * The governing rule under test: acceptance is the buyer's authority and
 * nothing more. It can never stand in for merchant approval, and it can never
 * move a price.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ApplicationServiceError, OpenCommerceService } from '../src/application/index.ts';
import { withContractHash } from '../src/hash/contract-hash.ts';
import type { CommerceContractV0 } from '../src/contract/types.ts';
import type {
  ContractId,
  ContractRepository,
  ContractSummary,
  MerchantId,
} from '../src/ports/contract-repository.ts';
import {
  InMemoryEventRepository,
  InMemoryQuoteRepository,
  InMemorySessionRepository,
} from './helpers/in-memory-repositories.ts';
import { hashedLodgingContract } from './fixtures/synthetic.ts';

class InMemoryContractRepository implements ContractRepository {
  private current: CommerceContractV0;

  constructor(current: CommerceContractV0) {
    this.current = current;
  }

  setCurrent(contract: CommerceContractV0): void {
    this.current = contract;
  }

  async getContract(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0 | null> {
    return this.current.merchant_id === merchantId && this.current.contract_id === contractId
      ? this.current
      : null;
  }

  async listContracts(merchantId: MerchantId): Promise<readonly ContractSummary[]> {
    if (this.current.merchant_id !== merchantId) return [];
    return [{
      contract_id: this.current.contract_id,
      merchant_id: this.current.merchant_id,
      version: this.current.version,
      status: this.current.status,
      contract_hash: this.current.contract_hash,
      created_at: this.current.created_at,
    }];
  }

  async getPublishedContract(merchantId: MerchantId): Promise<CommerceContractV0 | null> {
    return this.current.merchant_id === merchantId && this.current.status === 'published'
      ? this.current
      : null;
  }

  async getExactContractVersion(
    merchantId: MerchantId,
    contractId: ContractId,
    version: number,
    contractHash: string,
  ): Promise<CommerceContractV0 | null> {
    return this.current.merchant_id === merchantId &&
      this.current.contract_id === contractId &&
      this.current.version === version &&
      this.current.contract_hash === contractHash
      ? this.current
      : null;
  }

  async putDraft(_merchantId: MerchantId, contract: CommerceContractV0): Promise<void> {
    this.current = contract;
  }

  async publish(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0> {
    const contract = await this.getContract(merchantId, contractId);
    if (contract === null) throw new Error('Contract not found');
    this.current = { ...contract, status: 'published' };
    return this.current;
  }
}

function eventId(operationKey: string, ordinal: number, type: string): string {
  return `evt_${operationKey}_${ordinal}_${type}`;
}

function harness(contract: CommerceContractV0) {
  const contracts = new InMemoryContractRepository(contract);
  const quotes = new InMemoryQuoteRepository();
  const sessions = new InMemorySessionRepository();
  const events = new InMemoryEventRepository();
  const service = new OpenCommerceService({ contracts, quotes, sessions, events, eventId });
  return { contracts, quotes, sessions, events, service };
}

function hasServiceCode(code: ApplicationServiceError['code']) {
  return (error: unknown): boolean =>
    error instanceof ApplicationServiceError && error.code === code;
}

const RESOLVED_AT = 1_800_001_000_000;
const APPROVED_AT = 1_800_001_000_100;
const ACCEPTED_AT = 1_800_001_000_200;

async function reviewedQuote(
  service: OpenCommerceService,
  contract: CommerceContractV0,
  quoteId: string,
  operationKey: string,
) {
  const result = await service.createDraftQuote({
    merchantId: contract.merchant_id,
    contractId: contract.contract_id,
    inputs: { nights: 2 },
    quoteId,
    operationKey,
    now: RESOLVED_AT,
  });
  assert.equal(result.status, 'created');
  if (result.status !== 'created') throw new Error('Expected a created Quote');
  assert.equal(result.quote.status, 'needs_merchant_review');
  return result.quote;
}

async function issuedQuote(
  service: OpenCommerceService,
  contract: CommerceContractV0,
  quoteId: string,
  key: string,
) {
  const quote = await reviewedQuote(service, contract, quoteId, `create_${key}`);
  const result = await service.issueQuote({
    merchantId: contract.merchant_id,
    quoteId: quote.quote_id,
    operationKey: `issue_${key}`,
    now: APPROVED_AT,
  });
  assert.equal(result.quote.status, 'issued');
  return result.quote;
}

async function publishedContract(): Promise<CommerceContractV0> {
  const base = await hashedLodgingContract();
  return { ...base, status: 'published' as const };
}

describe('buyer acceptance of a Quote', () => {
  it('refuses to accept a Quote still awaiting merchant review, and changes nothing', async () => {
    const published = await publishedContract();
    const { service, quotes, events } = harness(published);
    const quote = await reviewedQuote(service, published, 'q_needs_review', 'create_needs_review');

    await assert.rejects(
      service.acceptQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'accept_needs_review',
        now: ACCEPTED_AT,
      }),
      hasServiceCode('MERCHANT_APPROVAL_REQUIRED'),
    );

    // The buyer's attempt must not have approved anything on the merchant's behalf.
    const stored = await quotes.getQuote(published.merchant_id, quote.quote_id);
    assert.equal(stored?.status, 'needs_merchant_review');
    assert.deepEqual(
      (await events.listEvents(published.merchant_id)).map((event) => event.type),
      ['resolution_started', 'quote_created', 'merchant_review_requested'],
    );
  });

  it('accepts a merchant-issued Quote and records quote_accepted after quote_approved', async () => {
    const published = await publishedContract();
    const { service, quotes, events } = harness(published);
    const quote = await issuedQuote(service, published, 'q_accept', 'accept');

    const result = await service.acceptQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'accept_accept',
      now: ACCEPTED_AT,
    });

    assert.equal(result.quote.status, 'accepted');
    assert.equal(result.replayed, false);
    assert.equal(result.event.type, 'quote_accepted');
    assert.equal(result.event.quote_id, quote.quote_id);
    assert.equal(result.event.occurred_at, new Date(ACCEPTED_AT).toISOString());
    assert.deepEqual(result.event.payload, {
      from_status: 'issued',
      to_status: 'accepted',
      contract_hash: quote.contract_hash,
      total_amount_minor: quote.total.amount_minor,
      currency: quote.currency,
    });

    assert.equal((await quotes.getQuote(published.merchant_id, quote.quote_id))?.status, 'accepted');
    assert.deepEqual(
      (await events.listEvents(published.merchant_id)).map((event) => event.type),
      [
        'resolution_started',
        'quote_created',
        'merchant_review_requested',
        'quote_approved',
        'quote_accepted',
      ],
    );
  });

  it('never moves the price it accepts', async () => {
    const published = await publishedContract();
    const { service, quotes } = harness(published);
    const quote = await issuedQuote(service, published, 'q_price', 'price');

    const result = await service.acceptQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'accept_price',
      now: ACCEPTED_AT,
    });

    assert.deepEqual(result.quote.total, quote.total);
    assert.deepEqual(result.quote.line_items, quote.line_items);
    assert.equal(result.quote.contract_hash, quote.contract_hash);

    const stored = await quotes.getQuote(published.merchant_id, quote.quote_id);
    assert.deepEqual(stored?.total, quote.total);
    assert.deepEqual(stored?.line_items, quote.line_items);
  });

  it('correlates the acceptance to a Session when one is supplied', async () => {
    const published = await publishedContract();
    const { service } = harness(published);
    const quote = await issuedQuote(service, published, 'q_session', 'session');

    const result = await service.acceptQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      sessionId: 'session:accept:1',
      operationKey: 'accept_session',
      now: ACCEPTED_AT,
    });

    assert.equal(result.event.session_id, 'session:accept:1');
    assert.equal(result.event.mandate_id, undefined);
  });

  it('replays the same operation key without accepting twice', async () => {
    const published = await publishedContract();
    const { service, events } = harness(published);
    const quote = await issuedQuote(service, published, 'q_replay', 'replay');

    const first = await service.acceptQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'accept_replay',
      now: ACCEPTED_AT,
    });
    const retry = await service.acceptQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'accept_replay',
      now: ACCEPTED_AT + 5_000,
    });

    assert.equal(first.replayed, false);
    assert.equal(retry.replayed, true);
    assert.deepEqual(retry.event, first.event);
    assert.equal(
      (await events.listEvents(published.merchant_id)).filter((event) => event.type === 'quote_accepted').length,
      1,
    );
  });

  it('refuses a second acceptance under a different operation key', async () => {
    const published = await publishedContract();
    const { service } = harness(published);
    const quote = await issuedQuote(service, published, 'q_twice', 'twice');

    await service.acceptQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'accept_twice_first',
      now: ACCEPTED_AT,
    });

    await assert.rejects(
      service.acceptQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'accept_twice_second',
        now: ACCEPTED_AT + 1_000,
      }),
      hasServiceCode('INVALID_QUOTE_TRANSITION'),
    );
  });

  it('refuses to accept a rejected Quote', async () => {
    const published = await publishedContract();
    const { service } = harness(published);
    const quote = await reviewedQuote(service, published, 'q_rejected', 'create_rejected');
    await service.rejectQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'reject_rejected',
      now: APPROVED_AT,
    });

    await assert.rejects(
      service.acceptQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'accept_rejected',
        now: ACCEPTED_AT,
      }),
      hasServiceCode('INVALID_QUOTE_TRANSITION'),
    );
  });

  it('refuses to accept an issued Quote that has lapsed', async () => {
    const published = await publishedContract();
    const { service, quotes } = harness(published);
    const quote = await issuedQuote(service, published, 'q_expired', 'expired');
    const lapsed = Date.parse(quote.expires_at);

    await assert.rejects(
      service.acceptQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'accept_expired',
        now: lapsed,
      }),
      hasServiceCode('QUOTE_EXPIRED'),
    );

    assert.equal((await quotes.getQuote(published.merchant_id, quote.quote_id))?.status, 'issued');
  });

  it('refuses acceptance once the Commerce Contract has moved underneath the Quote', async () => {
    const published = await publishedContract();
    const { service, contracts, quotes } = harness(published);
    const quote = await issuedQuote(service, published, 'q_changed', 'changed');

    const changedItems = published.offerings.items.map((item) =>
      item.id === 'off_room_1'
        ? {
            ...item,
            values: {
              ...item.values,
              base_rate: { currency: 'USD' as const, amount_minor: 8_000 },
            },
          }
        : item,
    );
    const changed = await withContractHash({
      ...published,
      version: 2,
      offerings: { ...published.offerings, items: changedItems },
      contract_hash: undefined,
    });
    contracts.setCurrent(changed as CommerceContractV0);

    await assert.rejects(
      service.acceptQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'accept_changed',
        now: ACCEPTED_AT,
      }),
      hasServiceCode('CONTRACT_CHANGED'),
    );

    const stored = await quotes.getQuote(published.merchant_id, quote.quote_id);
    assert.equal(stored?.status, 'issued');
    assert.equal(stored?.contract_hash, quote.contract_hash);
  });

  it('refuses acceptance for a Quote belonging to another merchant', async () => {
    const published = await publishedContract();
    const { service } = harness(published);
    const quote = await issuedQuote(service, published, 'q_tenant', 'tenant');

    await assert.rejects(
      service.acceptQuote({
        merchantId: 'someone-else',
        quoteId: quote.quote_id,
        operationKey: 'accept_tenant',
        now: ACCEPTED_AT,
      }),
      hasServiceCode('QUOTE_NOT_FOUND'),
    );
  });
});
