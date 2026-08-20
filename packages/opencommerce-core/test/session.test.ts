import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ApplicationServiceError,
  ContractValidationError,
  OpenCommerceService,
  assertValidSession,
  completeSession,
  createEvent,
  createSession,
  withContractHash,
  type CommerceContractV0,
  type ContractId,
  type ContractRepository,
  type ContractSummary,
  type MerchantId,
} from '../src/index.ts';
import {
  InMemoryEventRepository,
  InMemoryQuoteRepository,
  InMemorySessionRepository,
} from './helpers/in-memory-repositories.ts';
import { hashedLodgingContract, syntheticLodgingContract } from './fixtures/synthetic.ts';

const NOW = Date.parse('2026-08-16T10:00:00.000Z');

class Contracts implements ContractRepository {
  private current: CommerceContractV0 | null;

  constructor(current: CommerceContractV0 | null) {
    this.current = current;
  }

  set(contract: CommerceContractV0 | null): void {
    this.current = contract;
  }

  async getContract(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0 | null> {
    return this.current?.merchant_id === merchantId && this.current.contract_id === contractId
      ? this.current
      : null;
  }

  async listContracts(merchantId: MerchantId): Promise<readonly ContractSummary[]> {
    if (this.current?.merchant_id !== merchantId) return [];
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
    return this.current?.merchant_id === merchantId && this.current.status === 'published'
      ? this.current
      : null;
  }

  async getExactContractVersion(
    merchantId: MerchantId,
    contractId: ContractId,
    version: number,
    contractHash: string,
  ): Promise<CommerceContractV0 | null> {
    return this.current?.merchant_id === merchantId &&
      this.current.contract_id === contractId &&
      this.current.version === version &&
      this.current.contract_hash === contractHash
      ? this.current
      : null;
  }

  async putDraft(_merchantId: MerchantId, contract: CommerceContractV0): Promise<void> {
    this.current = contract;
  }

  async publish(_merchantId: MerchantId, _contractId: ContractId): Promise<CommerceContractV0> {
    if (this.current === null) throw new Error('missing');
    this.current = { ...this.current, status: 'published' };
    return this.current;
  }
}

function eventId(operationKey: string, ordinal: number, type: string): string {
  return `evt:${operationKey}:${ordinal}:${type}`;
}

async function serviceFor(contract: CommerceContractV0) {
  const contracts = new Contracts(contract);
  const quotes = new InMemoryQuoteRepository();
  const sessions = new InMemorySessionRepository();
  const events = new InMemoryEventRepository();
  const service = new OpenCommerceService({ contracts, quotes, sessions, events, eventId });
  return { contracts, quotes, sessions, events, service };
}

describe('Commerce Session domain', () => {
  it('accepts an exact Contract binding and canonicalizes the input snapshot', async () => {
    const published = { ...(await hashedLodgingContract()), status: 'published' as const };
    const session = createSession({
      sessionId: 'session:one',
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intentSnapshot: 'Book two nights',
      inputSnapshot: { z: true, nights: 2 },
      now: NOW,
    });
    assert.equal(session.state, 'resolving');
    assert.deepEqual(Object.keys(session.input_snapshot), ['nights', 'z']);
    assert.equal(Object.isFrozen(session), true);
  });

  it('rejects invalid identity, hash, timestamps, hostile input, and state/Quote combinations', async () => {
    const published = { ...(await hashedLodgingContract()), status: 'published' as const };
    const base = {
      sessionId: 'session:bad',
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intentSnapshot: 'Book',
      inputSnapshot: { nights: 1 },
      now: NOW,
    };
    assert.throws(() => createSession({ ...base, sessionId: '' }), ContractValidationError);
    assert.throws(() => createSession({ ...base, sessionId: 'x'.repeat(257) }), ContractValidationError);
    assert.throws(() => createSession({ ...base, intentSnapshot: '   ' }), ContractValidationError);
    assert.throws(() => createSession({ ...base, intentSnapshot: 'x'.repeat(4097) }), ContractValidationError);
    assert.throws(() => createSession({ ...base, now: -1 }), ContractValidationError);
    assert.throws(() => createSession({ ...base, contractHash: 'bad' }), ContractValidationError);
    assert.throws(() => createSession({ ...base, inputSnapshot: { nights: 1.5 } }), ContractValidationError);
    assert.throws(
      () => assertValidSession({ ...createSession(base), created_at: '2026-08-16' }),
      ContractValidationError,
    );
    assert.throws(
      () => assertValidSession({
        ...createSession(base),
        updated_at: new Date(NOW - 1).toISOString(),
      }),
      ContractValidationError,
    );
    assert.throws(
      () => completeSession(createSession(base), { state: 'needs_input', now: NOW - 1 }),
      ContractValidationError,
    );
    assert.throws(
      () => assertValidSession({ ...createSession(base), state: 'open' }),
      ContractValidationError,
    );
    assert.throws(
      () => assertValidSession({ ...createSession(base), quote_id: 'quote:x' }),
      ContractValidationError,
    );
    assert.throws(
      () => assertValidSession({ ...createSession(base), state: 'needs_input', quote_id: 'quote:x' }),
      ContractValidationError,
    );
    assert.throws(
      () => completeSession(completeSession(createSession(base), { state: 'needs_input', now: NOW }), { state: 'unresolvable', now: NOW }),
      ContractValidationError,
    );
  });
});

describe('Session-correlated events', () => {
  it('preserves optional Session correlation while legacy events remain valid', () => {
    const legacy = createEvent({
      eventId: 'event:legacy',
      merchantId: 'merchant:one',
      type: 'intent_received',
      payload: {},
      now: NOW,
      idempotencyKey: 'legacy',
    });
    assert.equal(legacy.session_id, undefined);
    const correlated = createEvent({
      eventId: 'event:session',
      merchantId: 'merchant:one',
      sessionId: 'session:one',
      type: 'intent_received',
      payload: {},
      now: NOW,
      idempotencyKey: 'session',
    });
    assert.equal(correlated.session_id, 'session:one');
    assert.throws(() => createEvent({
      eventId: 'event:bad-session',
      merchantId: 'merchant:one',
      sessionId: '',
      type: 'intent_received',
      payload: {},
      now: NOW,
      idempotencyKey: 'bad-session',
    }), ContractValidationError);
  });
});

describe('OpenCommerce Session orchestration', () => {
  it('creates an open Session linked to one review Quote and ordered correlated Events', async () => {
    const published = { ...(await hashedLodgingContract()), status: 'published' as const };
    const { service, sessions, events } = await serviceFor(published);
    const result = await service.createCommerceSession({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intent: 'Book two nights',
      inputs: { nights: 2 },
      sessionId: 'session:created',
      quoteId: 'quote:created',
      operationKey: 'operation:session-created',
      now: NOW,
    });
    assert.equal(result.session.state, 'open');
    assert.equal(result.session.quote_id, 'quote:created');
    assert.equal(result.session.contract_hash, published.contract_hash);
    assert.equal(result.quote_result.status, 'created');
    assert.equal((await sessions.getSession(published.merchant_id, 'session:created'))?.state, 'open');
    const timeline = await events.listSessionEvents(published.merchant_id, 'session:created');
    assert.deepEqual(timeline.map((event) => event.type), [
      'intent_received',
      'inputs_updated',
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
    ]);
    assert.equal(timeline.every((event) => event.session_id === 'session:created'), true);
  });

  it('resolves the canonical persisted input snapshot against the exact bound Contract', async () => {
    const draft = syntheticLodgingContract();
    const published = await withContractHash({
      ...draft,
      status: 'published',
      inputs: [
        ...draft.inputs,
        { key: 'choice', label: 'Choice', type: 'select', required: true, options: ['é'] },
      ],
    });
    const contracts = new class extends Contracts {
      override async getContract(): Promise<CommerceContractV0 | null> {
        throw new Error('Session quote resolution must not re-read the current Contract');
      }
    }(published);
    const quotes = new InMemoryQuoteRepository();
    const sessions = new InMemorySessionRepository();
    const events = new InMemoryEventRepository();
    const service = new OpenCommerceService({ contracts, quotes, sessions, events, eventId });

    const result = await service.createCommerceSession({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intent: 'Book with canonical choice',
      inputs: { nights: 2, choice: 'e\u0301' },
      sessionId: 'session:canonical-input',
      quoteId: 'quote:canonical-input',
      operationKey: 'operation:canonical-input',
      now: NOW,
    });

    assert.equal(result.session.input_snapshot['choice'], 'é');
    assert.equal(result.quote_result.status, 'created');
    if (result.quote_result.status === 'created') {
      assert.equal(result.quote_result.quote.contract_version, result.session.contract_version);
      assert.equal(result.quote_result.quote.contract_hash, result.session.contract_hash);
    }
  });

  it('persists needs_input and unresolvable Sessions without Quotes', async () => {
    const published = { ...(await hashedLodgingContract()), status: 'published' as const };
    const missingHarness = await serviceFor(published);
    const missing = await missingHarness.service.createCommerceSession({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intent: 'Book',
      inputs: {},
      sessionId: 'session:missing',
      quoteId: 'quote:missing',
      operationKey: 'operation:missing',
      now: NOW,
    });
    assert.equal(missing.session.state, 'needs_input');
    assert.equal(missing.session.quote_id, undefined);
    assert.equal((await missingHarness.quotes.listQuotes(published.merchant_id)).length, 0);

    const unresolvedHarness = await serviceFor(published);
    const unresolved = await unresolvedHarness.service.createCommerceSession({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intent: 'Book for too many guests',
      inputs: { nights: 1, guests: 99 },
      sessionId: 'session:unresolvable',
      quoteId: 'quote:unresolvable',
      operationKey: 'operation:unresolvable',
      now: NOW,
    });
    assert.equal(unresolved.session.state, 'unresolvable');
    assert.equal(unresolved.session.quote_id, undefined);
    assert.equal((await unresolvedHarness.quotes.listQuotes(published.merchant_id)).length, 0);
  });

  it('fails closed on exact Contract mismatch before writing Session state', async () => {
    const published = { ...(await hashedLodgingContract()), status: 'published' as const };
    const { service, sessions, events } = await serviceFor(published);
    await assert.rejects(
      service.createCommerceSession({
        merchantId: published.merchant_id,
        contractId: published.contract_id,
        contractVersion: published.version + 1,
        contractHash: published.contract_hash,
        intent: 'Book',
        inputs: { nights: 1 },
        sessionId: 'session:mismatch',
        quoteId: 'quote:mismatch',
        operationKey: 'operation:mismatch',
        now: NOW,
      }),
      (error: unknown) =>
        error instanceof ApplicationServiceError && error.code === 'CONTRACT_NOT_FOUND',
    );
    assert.equal(await sessions.getSession(published.merchant_id, 'session:mismatch'), null);
    assert.equal((await events.listEvents(published.merchant_id)).length, 0);
  });
});
