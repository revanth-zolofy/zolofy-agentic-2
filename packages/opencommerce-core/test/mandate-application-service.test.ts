import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  ApplicationServiceError,
  OpenCommerceService,
  canonicalize,
  consumeMandate,
  expireMandate,
  type CommerceContractV0,
  type ContractId,
  type ContractRepository,
  type ContractSummary,
  type MandateAuthorizationVerifier,
  type MandateBody,
  type MerchantId,
} from '../src/index.ts';
import {
  InMemoryEventRepository,
  InMemoryMandateRepository,
  InMemoryQuoteRepository,
  InMemorySessionRepository,
} from './helpers/in-memory-repositories.ts';
import { hashedLodgingContract } from './fixtures/synthetic.ts';

class InMemoryContractRepository implements ContractRepository {
  private current: CommerceContractV0;

  constructor(current: CommerceContractV0) {
    this.current = current;
  }

  async getContract(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0 | null> {
    return this.current.merchant_id === merchantId && this.current.contract_id === contractId ? this.current : null;
  }

  async listContracts(merchantId: MerchantId): Promise<readonly ContractSummary[]> {
    return this.current.merchant_id === merchantId ? [{
      contract_id: this.current.contract_id,
      merchant_id: this.current.merchant_id,
      version: this.current.version,
      status: this.current.status,
      contract_hash: this.current.contract_hash,
      created_at: this.current.created_at,
    }] : [];
  }

  async getPublishedContract(merchantId: MerchantId): Promise<CommerceContractV0 | null> {
    return this.current.merchant_id === merchantId && this.current.status === 'published' ? this.current : null;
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

  async publish(): Promise<CommerceContractV0> {
    this.current = { ...this.current, status: 'published' };
    return this.current;
  }
}

const hasher = {
  async sha256Hex(bytes: Uint8Array): Promise<string> {
    return createHash('sha256').update(bytes).digest('hex');
  },
};

function eventId(operationKey: string, ordinal: number, type: string): string {
  return `evt_${operationKey}_${ordinal}_${type}`;
}

function signer(): MandateAuthorizationVerifier {
  return {
    async signCoreMandate(body: MandateBody, bodyDigest: string): Promise<string> {
      return `core:${body.mandate_id}:${bodyDigest}`;
    },
    async verifyCoreMandate(body: MandateBody, bodyDigest: string, authorization: string): Promise<boolean> {
      return authorization === `core:${body.mandate_id}:${bodyDigest}`;
    },
  };
}

function legacyOnlySigner(): MandateAuthorizationVerifier {
  return {
    async signCoreMandate(body: MandateBody, bodyDigest: string): Promise<string> {
      return `legacy:${body.mandate_id}:${bodyDigest}`;
    },
    async verifyCoreMandate(): Promise<boolean> {
      return false;
    },
  };
}

async function harness() {
  const base = await hashedLodgingContract();
  const published = { ...base, status: 'published' as const };
  const contracts = new InMemoryContractRepository(published);
  const quotes = new InMemoryQuoteRepository();
  const sessions = new InMemorySessionRepository();
  const mandates = new InMemoryMandateRepository();
  const events = new InMemoryEventRepository();
  const service = new OpenCommerceService({ contracts, quotes, sessions, mandates, events, eventId, hasher, mandateAuthorization: signer() });
  return { published, service, quotes, sessions, mandates, events };
}

async function openSession(
  service: OpenCommerceService,
  contract: CommerceContractV0,
  ids: { readonly sessionId: string; readonly quoteId: string; readonly operationKey: string } = {
    sessionId: 'session:mandate:1',
    quoteId: 'quote:mandate:1',
    operationKey: 'create:session:mandate',
  },
) {
  const result = await service.createCommerceSession({
    merchantId: contract.merchant_id,
    contractId: contract.contract_id,
    contractVersion: contract.version,
    contractHash: contract.contract_hash,
    intent: 'Book one night',
    inputs: { nights: 1 },
    sessionId: ids.sessionId,
    quoteId: ids.quoteId,
    operationKey: ids.operationKey,
    now: 1_787_000_000_000,
  });
  assert.equal(result.session.state, 'open');
  return result;
}

describe('OpenCommerce mandate application service', () => {
  it('issues from an open Session and exact persisted Quote/Contract binding only', async () => {
    const { published, service, mandates, events } = await harness();
    const sessionResult = await openSession(service, published);
    const issued = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:issued:1',
      ttlSeconds: 900,
      operationKey: 'issue:mandate:1',
      now: 1_787_000_001_000,
    });

    assert.equal(issued.mandate.status, 'active');
    assert.equal(issued.mandate.body.session_id, sessionResult.session.session_id);
    assert.equal(issued.mandate.body.quote_id, sessionResult.session.quote_id);
    assert.equal(issued.mandate.body.contract_hash, published.contract_hash);
    assert.equal(issued.mandate.body_digest, `sha256:${createHash('sha256').update(canonicalize(issued.mandate.body)).digest('hex')}`);
    assert.equal((await mandates.listMandates(published.merchant_id)).length, 1);
    assert.deepEqual(
      (await events.listSessionEvents(published.merchant_id, sessionResult.session.session_id)).map((event) => event.type),
      ['intent_received', 'inputs_updated', 'resolution_started', 'quote_created', 'merchant_review_requested', 'quote_approved', 'mandate_issued'],
    );
  });

  it('rejects a second active Mandate for the same Session or Quote', async () => {
    const { published, service } = await harness();
    const sessionResult = await openSession(service, published);
    await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:issued:1',
      ttlSeconds: 900,
      operationKey: 'issue:mandate:1',
      now: 1_787_000_001_000,
    });

    await assert.rejects(
      service.issueMandate({
        merchantId: published.merchant_id,
        sessionId: sessionResult.session.session_id,
        mandateId: 'mandate:issued:2',
        ttlSeconds: 900,
        operationKey: 'issue:mandate:2',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_ACTIVE_CONFLICT',
    );
  });

  it('expires one active Mandate once when Session and Quote active lookups return the same row', async () => {
    const { published, service, mandates, events } = await harness();
    const sessionResult = await openSession(service, published);
    const first = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:reissue:old',
      ttlSeconds: 1,
      operationKey: 'issue:mandate:old',
      now: 1_787_000_001_000,
    });
    assert.equal(first.mandate.status, 'active');

    const second = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:reissue:new',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:new',
      now: 1_787_000_003_000,
    });

    assert.equal(second.mandate.status, 'active');
    assert.equal((await mandates.getMandate(published.merchant_id, first.mandate.body.mandate_id))?.status, 'expired');
    assert.equal((await mandates.getMandate(published.merchant_id, second.mandate.body.mandate_id))?.status, 'active');
    assert.equal(
      (await events.listEvents(published.merchant_id)).filter((event) => event.type === 'mandate_expired').length,
      1,
    );
  });

  it('rejects direct duplicate Mandate ids across different semantic requests', async () => {
    const { published, service } = await harness();
    const sessionResult = await openSession(service, published);
    await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:duplicate:id',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:duplicate:one',
      now: 1_787_000_001_000,
    });

    await assert.rejects(
      service.issueMandate({
        merchantId: published.merchant_id,
        sessionId: sessionResult.session.session_id,
        mandateId: 'mandate:duplicate:id',
        ttlSeconds: 120,
        operationKey: 'issue:mandate:duplicate:two',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'IDEMPOTENCY_CONFLICT',
    );
  });

  it('validates current digest, signature context, lifecycle, expiry, and bindings', async () => {
    const { published, service, mandates } = await harness();
    const sessionResult = await openSession(service, published);
    const issued = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:validate:1',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:validate',
      now: 1_787_000_001_000,
    });

    assert.equal((await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_010_000,
    })).valid, true);

    await mandates.putMandate(published.merchant_id, {
      ...issued.mandate,
      merchant_authorization: `legacy:${issued.mandate.body.mandate_id}:${issued.mandate.body_digest}`,
    });
    assert.equal((await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_011_000,
    })).valid, false);

    await mandates.putMandate(published.merchant_id, issued.mandate);
    const expired = await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_061_000,
    });
    assert.equal(expired.valid, false);
    assert.equal((await mandates.getMandate(published.merchant_id, issued.mandate.body.mandate_id))?.status, 'expired');
  });

  it('checks Mandate digest and authorization before terminal lifecycle status', async () => {
    const { published, service, mandates } = await harness();
    const sessionResult = await openSession(service, published);
    const issued = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:validate:terminal',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:terminal',
      now: 1_787_000_001_000,
    });
    const expired = expireMandate(issued.mandate, new Date(Date.parse(issued.mandate.created_at) + 1_000).toISOString());
    await mandates.transitionMandate(published.merchant_id, expired);
    await mandates.putMandate(published.merchant_id, {
      ...expired,
      body_digest: `sha256:${'0'.repeat(64)}`,
    });

    const tampered = await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_010_000,
    });
    assert.equal(tampered.valid, false);
    assert.equal(tampered.reason, 'body_digest_mismatch');

    await mandates.putMandate(published.merchant_id, {
      ...expired,
      merchant_authorization: 'core:wrong',
    });
    const unauthorized = await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_010_000,
    });
    assert.equal(unauthorized.valid, false);
    assert.equal(unauthorized.reason, 'authorization_invalid');

    await mandates.putMandate(published.merchant_id, expired);
    const terminal = await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_010_000,
    });
    assert.equal(terminal.valid, false);
    assert.equal(terminal.reason, 'expired');
  });

  it('requires consume requests to match Session binding and returns expiry as a terminal result', async () => {
    const { published, service, mandates } = await harness();
    const sessionResult = await openSession(service, published);
    const issued = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:consume:binding',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:consume',
      now: 1_787_000_001_000,
    });

    await assert.rejects(
      service.consumeMandate({
        merchantId: published.merchant_id,
        sessionId: 'session:other',
        mandateId: issued.mandate.body.mandate_id,
        operationKey: 'consume:wrong-session',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_BINDING_MISMATCH',
    );

    const expired = await service.consumeMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      operationKey: 'consume:at-expiry',
      now: Date.parse(issued.mandate.body.expires_at),
    });
    assert.equal(expired.mandate.status, 'expired');
    assert.equal(expired.event.type, 'mandate_expired');
    assert.equal((await mandates.getMandate(published.merchant_id, issued.mandate.body.mandate_id))?.status, 'expired');
    const replay = await service.consumeMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      operationKey: 'consume:at-expiry',
      now: Date.parse(issued.mandate.body.expires_at),
    });
    assert.equal(replay.replayed, true);
    assert.equal(replay.event.type, 'mandate_expired');

    const second = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:consume:ok',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:consume:ok',
      now: 1_787_000_002_000,
    });
    const consumed = await service.consumeMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: second.mandate.body.mandate_id,
      operationKey: 'consume:ok',
      now: 1_787_000_003_000,
    });
    assert.equal(consumed.mandate.status, 'consumed');
    assert.equal(consumeMandate(second.mandate, new Date(1_787_000_003_000).toISOString()).status, 'consumed');
  });

  it('rejects Mandate lifecycle idempotency-key reuse across another Mandate or Session', async () => {
    const { published, service } = await harness();
    const first = await openSession(service, published, {
      sessionId: 'session:lifecycle:a',
      quoteId: 'quote:lifecycle:a',
      operationKey: 'create:session:lifecycle:a',
    });
    const second = await openSession(service, published, {
      sessionId: 'session:lifecycle:b',
      quoteId: 'quote:lifecycle:b',
      operationKey: 'create:session:lifecycle:b',
    });
    const firstMandate = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: first.session.session_id,
      mandateId: 'mandate:lifecycle:a',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:lifecycle:a',
      now: 1_787_000_001_000,
    });
    const secondMandate = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: second.session.session_id,
      mandateId: 'mandate:lifecycle:b',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:lifecycle:b',
      now: 1_787_000_001_000,
    });

    const revoked = await service.revokeMandate({
      merchantId: published.merchant_id,
      sessionId: first.session.session_id,
      mandateId: firstMandate.mandate.body.mandate_id,
      operationKey: 'same:revoke:key',
      now: 1_787_000_002_000,
    });
    assert.equal(revoked.mandate.status, 'revoked');
    await assert.rejects(
      service.revokeMandate({
        merchantId: published.merchant_id,
        sessionId: second.session.session_id,
        mandateId: secondMandate.mandate.body.mandate_id,
        operationKey: 'same:revoke:key',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'IDEMPOTENCY_CONFLICT',
    );

    const third = await openSession(service, published, {
      sessionId: 'session:lifecycle:c',
      quoteId: 'quote:lifecycle:c',
      operationKey: 'create:session:lifecycle:c',
    });
    const fourth = await openSession(service, published, {
      sessionId: 'session:lifecycle:d',
      quoteId: 'quote:lifecycle:d',
      operationKey: 'create:session:lifecycle:d',
    });
    const thirdMandate = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: third.session.session_id,
      mandateId: 'mandate:lifecycle:c',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:lifecycle:c',
      now: 1_787_000_001_000,
    });
    const fourthMandate = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: fourth.session.session_id,
      mandateId: 'mandate:lifecycle:d',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:lifecycle:d',
      now: 1_787_000_001_000,
    });
    await service.consumeMandate({
      merchantId: published.merchant_id,
      sessionId: third.session.session_id,
      mandateId: thirdMandate.mandate.body.mandate_id,
      operationKey: 'same:consume:key',
      now: 1_787_000_002_000,
    });
    await assert.rejects(
      service.consumeMandate({
        merchantId: published.merchant_id,
        sessionId: fourth.session.session_id,
        mandateId: fourthMandate.mandate.body.mandate_id,
        operationKey: 'same:consume:key',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'IDEMPOTENCY_CONFLICT',
    );
  });

  it('fails closed on consume when stored Mandate authority or canonical amount binding is invalid', async () => {
    const { published, service, mandates } = await harness();
    const sessionResult = await openSession(service, published);
    const issued = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:consume:authority',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:consume:authority',
      now: 1_787_000_001_000,
    });

    await mandates.putMandate(published.merchant_id, {
      ...issued.mandate,
      body_digest: `sha256:${'0'.repeat(64)}`,
    });
    await assert.rejects(
      service.consumeMandate({
        merchantId: published.merchant_id,
        sessionId: sessionResult.session.session_id,
        mandateId: issued.mandate.body.mandate_id,
        operationKey: 'consume:bad:digest',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_AUTHORIZATION_INVALID',
    );

    await mandates.putMandate(published.merchant_id, {
      ...issued.mandate,
      merchant_authorization: 'core:wrong',
    });
    await assert.rejects(
      service.consumeMandate({
        merchantId: published.merchant_id,
        sessionId: sessionResult.session.session_id,
        mandateId: issued.mandate.body.mandate_id,
        operationKey: 'consume:bad:authorization',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_AUTHORIZATION_INVALID',
    );

    const badBody = {
      ...issued.mandate.body,
      total: {
        ...issued.mandate.body.total,
        amount_minor: issued.mandate.body.total.amount_minor + 1,
      },
    };
    const badDigest = `sha256:${createHash('sha256').update(canonicalize(badBody)).digest('hex')}`;
    await mandates.putMandate(published.merchant_id, {
      ...issued.mandate,
      body: badBody,
      body_digest: badDigest,
      merchant_authorization: await signer().signCoreMandate(badBody, badDigest),
    });
    await assert.rejects(
      service.consumeMandate({
        merchantId: published.merchant_id,
        sessionId: sessionResult.session.session_id,
        mandateId: issued.mandate.body.mandate_id,
        operationKey: 'consume:bad:amount',
        now: 1_787_000_002_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_BINDING_MISMATCH',
    );
  });

  it('fails closed when the signer only produces legacy context authorizations', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const contracts = new InMemoryContractRepository(published);
    const quotes = new InMemoryQuoteRepository();
    const sessions = new InMemorySessionRepository();
    const mandates = new InMemoryMandateRepository();
    const events = new InMemoryEventRepository();
    const service = new OpenCommerceService({
      contracts,
      quotes,
      sessions,
      mandates,
      events,
      eventId,
      hasher,
      mandateAuthorization: legacyOnlySigner(),
    });
    const sessionResult = await openSession(service, published);
    const issued = await service.issueMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: 'mandate:legacy:1',
      ttlSeconds: 60,
      operationKey: 'issue:mandate:legacy',
      now: 1_787_000_001_000,
    });
    assert.equal((await service.validateMandate({
      merchantId: published.merchant_id,
      sessionId: sessionResult.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      now: 1_787_000_002_000,
    })).valid, false);
  });
});
