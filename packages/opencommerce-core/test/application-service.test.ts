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

async function createReviewedQuote(
  service: OpenCommerceService,
  contract: CommerceContractV0,
  quoteId: string,
  operationKey: string,
  inputs: Readonly<Record<string, unknown>> = { nights: 1 },
) {
  const result = await service.createDraftQuote({
    merchantId: contract.merchant_id,
    contractId: contract.contract_id,
    inputs,
    quoteId,
    operationKey,
    now: 1_800_001_000_000,
  });
  assert.equal(result.status, 'created');
  if (result.status !== 'created') throw new Error('Expected a created Quote');
  return result.quote;
}

describe('OpenCommerce application service', () => {
  it('creates a reviewed draft then issues it under the current authorized contract', async () => {
    const draft = await hashedLodgingContract();
    const published = { ...draft, status: 'published' as const };
    const contracts = new InMemoryContractRepository(published);
    const quotes = new InMemoryQuoteRepository();
    const sessions = new InMemorySessionRepository();
    const events = new InMemoryEventRepository();
    const service = new OpenCommerceService({ contracts, quotes, sessions, events, eventId });

    const created = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 2 },
      quoteId: 'q_happy',
      operationKey: 'create_happy',
      now: 1_800_000_000_000,
    });

    assert.equal(created.status, 'created');
    if (created.status !== 'created') return;
    assert.equal(created.quote.status, 'needs_merchant_review');

    const issued = await service.issueQuote({
      merchantId: published.merchant_id,
      quoteId: created.quote.quote_id,
      operationKey: 'issue_happy',
      now: 1_800_000_000_100,
    });

    assert.equal(issued.quote.status, 'issued');
    assert.equal(issued.quote.contract_hash, published.contract_hash);

    const storedEvents = await events.listEvents(published.merchant_id);
    assert.deepEqual(storedEvents.map((event) => event.type), [
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
      'quote_approved',
    ]);
  });

  it('edits a reviewable Quote, recomputes total, and records the exact diff', async () => {
    const draft = await hashedLodgingContract();
    const published = { ...draft, status: 'published' as const };
    const contracts = new InMemoryContractRepository(published);
    const quotes = new InMemoryQuoteRepository();
    const sessions = new InMemorySessionRepository();
    const events = new InMemoryEventRepository();
    const service = new OpenCommerceService({ contracts, quotes, sessions, events, eventId });

    const created = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 2 },
      quoteId: 'q_edit',
      operationKey: 'create_edit',
      now: 1_800_000_100_000,
    });
    assert.equal(created.status, 'created');
    if (created.status !== 'created') return;

    const line = created.quote.line_items[0];
    assert.ok(line);
    const edited = await service.editDraftQuote({
      merchantId: published.merchant_id,
      quoteId: created.quote.quote_id,
      edits: [{
        type: 'set_line_item_amount',
        line_id: line.line_id,
        amount_minor: 15_000,
        reason: 'Merchant-adjusted rate',
      }],
      operationKey: 'edit_once',
      now: 1_800_000_100_100,
    });

    assert.equal(edited.quote.total.amount_minor, 15_000);
    assert.deepEqual(edited.diff, [
      {
        path: '/line_items/0/amount/amount_minor',
        before: 14_000,
        after: 15_000,
        reason: 'Merchant-adjusted rate',
      },
      { path: '/total/amount_minor', before: 14_000, after: 15_000 },
    ]);
    assert.equal(edited.event.type, 'quote_edited');
    assert.deepEqual(edited.event.payload['diff'], edited.diff);
  });

  it('rejects a reviewable Quote without deleting its history', async () => {
    const draft = await hashedLodgingContract();
    const published = { ...draft, status: 'published' as const };
    const contracts = new InMemoryContractRepository(published);
    const quotes = new InMemoryQuoteRepository();
    const sessions = new InMemorySessionRepository();
    const events = new InMemoryEventRepository();
    const service = new OpenCommerceService({ contracts, quotes, sessions, events, eventId });

    const created = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 1 },
      quoteId: 'q_reject',
      operationKey: 'create_reject',
      now: 1_800_000_200_000,
    });
    assert.equal(created.status, 'created');
    if (created.status !== 'created') return;

    const rejected = await service.rejectQuote({
      merchantId: published.merchant_id,
      quoteId: created.quote.quote_id,
      operationKey: 'reject_once',
      now: 1_800_000_200_100,
    });

    assert.equal(rejected.quote.status, 'rejected');
    assert.equal(rejected.event.type, 'quote_rejected');
    assert.deepEqual(
      (await events.listEvents(published.merchant_id)).map((event) => event.type),
      ['resolution_started', 'quote_created', 'merchant_review_requested', 'quote_rejected'],
    );
  });

  it('does not issue while the current Commerce Contract is still draft', async () => {
    const draft = await hashedLodgingContract();
    const { service } = harness(draft);
    const quote = await createReviewedQuote(service, draft, 'q_draft_contract', 'create_draft_contract');

    await assert.rejects(
      service.issueQuote({
        merchantId: draft.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'issue_draft_contract',
        now: 1_800_001_000_100,
      }),
      hasServiceCode('CONTRACT_NOT_PUBLISHED'),
    );
  });

  for (const state of ['extracted', 'rejected'] as const) {
    it(`blocks issue when commercially influential content is ${state}`, async () => {
      const base = await hashedLodgingContract();
      const blocked: CommerceContractV0 = {
        ...base,
        status: 'published',
        trust: [{ path: '/pricing/0', state }],
      };
      const { service } = harness(blocked);
      const quote = await createReviewedQuote(
        service,
        blocked,
        `q_${state}_contract`,
        `create_${state}_contract`,
      );

      await assert.rejects(
        service.issueQuote({
          merchantId: blocked.merchant_id,
          quoteId: quote.quote_id,
          operationKey: `issue_${state}_contract`,
          now: 1_800_001_000_100,
        }),
        hasServiceCode('CONTRACT_NOT_AUTHORIZED'),
      );
    });
  }

  it('never rewrites a stale Quote hash when the current contract changes', async () => {
    const base = await hashedLodgingContract();
    const original = { ...base, status: 'published' as const };
    const { service, contracts, quotes } = harness(original);
    const quote = await createReviewedQuote(service, original, 'q_stale', 'create_stale');

    const changedItems = original.offerings.items.map((item) =>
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
      ...original,
      version: 2,
      offerings: { ...original.offerings, items: changedItems },
      contract_hash: undefined,
    });
    contracts.setCurrent(changed as CommerceContractV0);

    await assert.rejects(
      service.issueQuote({
        merchantId: original.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'issue_stale',
        now: 1_800_001_000_100,
      }),
      hasServiceCode('CONTRACT_CHANGED'),
    );

    const stored = await quotes.getQuote(original.merchant_id, quote.quote_id);
    assert.equal(stored?.contract_hash, quote.contract_hash);
    assert.equal(stored?.status, 'needs_merchant_review');
  });

  it('uses the operation key as the create idempotency boundary even if a retry supplies another Quote id', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service, quotes, events } = harness(published);

    const first = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 2 },
      quoteId: 'q_idempotent_first',
      operationKey: 'create_idempotent',
      now: 1_800_002_000_000,
    });
    assert.equal(first.status, 'created');

    const retry = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 2 },
      quoteId: 'q_idempotent_retry',
      operationKey: 'create_idempotent',
      now: 1_800_002_999_999,
    });
    assert.equal(retry.status, 'created');
    if (retry.status !== 'created') return;

    assert.equal(retry.quote.quote_id, 'q_idempotent_first');
    assert.equal((await quotes.listQuotes(published.merchant_id)).length, 1);
    const storedEvents = await events.listEvents(published.merchant_id);
    assert.deepEqual(storedEvents.map((event) => event.type), [
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
    ]);
    assert.equal(storedEvents[0]?.occurred_at, new Date(1_800_002_000_000).toISOString());
  });

  it('treats an unresolvable operation as terminal and never creates a Quote on retry', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service, quotes, events } = harness(published);

    const first = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 1, guests: 8 },
      quoteId: 'q_unresolvable',
      operationKey: 'create_unresolvable',
      now: 1_800_003_000_000,
    });
    assert.equal(first.status, 'unresolvable');

    const retry = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 1, guests: 2 },
      quoteId: 'q_unresolvable_retry',
      operationKey: 'create_unresolvable',
      now: 1_800_003_000_100,
    });
    assert.equal(retry.status, 'unresolvable');
    assert.equal((await quotes.listQuotes(published.merchant_id)).length, 0);
    assert.deepEqual(
      (await events.listEvents(published.merchant_id)).map((event) => event.type),
      ['resolution_started', 'resolution_failed'],
    );
  });

  it('does not apply one issue operation key to two Quotes', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service, quotes, events } = harness(published);
    const first = await createReviewedQuote(service, published, 'q_issue_first', 'create_issue_first');
    const second = await createReviewedQuote(service, published, 'q_issue_second', 'create_issue_second');

    await service.issueQuote({
      merchantId: published.merchant_id,
      quoteId: first.quote_id,
      operationKey: 'issue_shared_key',
      now: 1_800_004_000_000,
    });

    await assert.rejects(
      service.issueQuote({
        merchantId: published.merchant_id,
        quoteId: second.quote_id,
        operationKey: 'issue_shared_key',
        now: 1_800_004_000_100,
      }),
      hasServiceCode('IDEMPOTENCY_CONFLICT'),
    );
    assert.equal((await quotes.getQuote(published.merchant_id, second.quote_id))?.status, 'needs_merchant_review');
    assert.equal(
      (await events.listEvents(published.merchant_id)).filter((event) => event.type === 'quote_approved').length,
      1,
    );
  });

  it('returns missing inputs without creating a Quote', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service, quotes, events } = harness(published);

    const result = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: {},
      quoteId: 'q_missing',
      operationKey: 'create_missing',
      now: 1_800_005_000_000,
    });

    assert.equal(result.status, 'missing_inputs');
    assert.equal((await quotes.listQuotes(published.merchant_id)).length, 0);
    assert.deepEqual(
      (await events.listEvents(published.merchant_id)).map((event) => event.type),
      ['resolution_started'],
    );
  });

  it('does not allow an issued Quote to be edited', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service } = harness(published);
    const quote = await createReviewedQuote(service, published, 'q_issued_edit', 'create_issued_edit');
    const issued = await service.issueQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'issue_before_edit',
      now: 1_800_005_100_000,
    });
    const line = issued.quote.line_items[0];
    assert.ok(line);

    await assert.rejects(
      service.editDraftQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        edits: [{ type: 'set_line_item_amount', line_id: line.line_id, amount_minor: 99_999 }],
        operationKey: 'edit_issued',
        now: 1_800_005_100_100,
      }),
      hasServiceCode('QUOTE_NOT_EDITABLE'),
    );
  });

  it('does not allow a rejected Quote to be issued', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service } = harness(published);
    const quote = await createReviewedQuote(service, published, 'q_rejected_issue', 'create_rejected_issue');
    await service.rejectQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'reject_before_issue',
      now: 1_800_005_200_000,
    });

    await assert.rejects(
      service.issueQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'issue_rejected',
        now: 1_800_005_200_100,
      }),
      hasServiceCode('INVALID_QUOTE_TRANSITION'),
    );
  });

  it('replays issue idempotently without duplicate events and preserves the injected timestamp', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service, quotes, events } = harness(published);
    const quote = await createReviewedQuote(service, published, 'q_issue_retry', 'create_issue_retry');
    const issueNow = 1_800_005_300_000;

    const first = await service.issueQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'issue_retry',
      now: issueNow,
    });
    const retry = await service.issueQuote({
      merchantId: published.merchant_id,
      quoteId: quote.quote_id,
      operationKey: 'issue_retry',
      now: issueNow + 99_999,
    });

    assert.equal(first.replayed, false);
    assert.equal(retry.replayed, true);
    assert.equal((await quotes.listQuotes(published.merchant_id)).length, 1);
    const approvals = (await events.listEvents(published.merchant_id))
      .filter((event) => event.type === 'quote_approved');
    assert.equal(approvals.length, 1);
    assert.equal(approvals[0]?.occurred_at, new Date(issueNow).toISOString());
  });

  it('treats the Quote total currency as part of the financial invariant', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const { service, quotes } = harness(published);
    const quote = await createReviewedQuote(service, published, 'q_total_currency', 'create_total_currency');
    await quotes.putQuote(published.merchant_id, {
      ...quote,
      total: { ...quote.total, currency: 'EUR' },
    });

    await assert.rejects(
      service.issueQuote({
        merchantId: published.merchant_id,
        quoteId: quote.quote_id,
        operationKey: 'issue_bad_total_currency',
        now: 1_800_006_000_000,
      }),
      hasServiceCode('QUOTE_TOTAL_INVALID'),
    );
  });
});
