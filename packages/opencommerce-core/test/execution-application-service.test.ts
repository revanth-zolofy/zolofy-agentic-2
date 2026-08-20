import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  ApplicationServiceError,
  OpenCommerceService,
  type CommerceContractV0,
  type ContractId,
  type ContractRepository,
  type ContractSummary,
  type ExecutionAdapterOutcome,
  type MandateAuthorizationVerifier,
  type MandateBody,
  type MerchantId,
} from '../src/index.ts';
import {
  InMemoryEventRepository,
  InMemoryExecutionRepository,
  InMemoryMandateRepository,
  InMemoryQuoteRepository,
  InMemorySessionRepository,
  ScriptedExecutionAdapter,
} from './helpers/in-memory-repositories.ts';
import { hashedLodgingContract } from './fixtures/synthetic.ts';

const T0 = 1_787_000_000_000;
const SUCCESS: ExecutionAdapterOutcome = { status: 'succeeded', provider_reference: 'provider:ok' };
const DEFINITE_FAILURE: ExecutionAdapterOutcome = {
  status: 'failed',
  failure_code: 'card_declined',
  failure_reason: 'Issuer declined',
};
const AMBIGUOUS: ExecutionAdapterOutcome = {
  status: 'in_doubt',
  failure_code: 'adapter_timeout',
  failure_reason: 'No response within the deadline',
};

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

async function harness() {
  const base = await hashedLodgingContract();
  const published = { ...base, status: 'published' as const };
  const contracts = new InMemoryContractRepository(published);
  const quotes = new InMemoryQuoteRepository();
  const sessions = new InMemorySessionRepository();
  const mandates = new InMemoryMandateRepository();
  const executions = new InMemoryExecutionRepository();
  const events = new InMemoryEventRepository();
  const adapter = new ScriptedExecutionAdapter();
  const service = new OpenCommerceService({
    contracts,
    quotes,
    sessions,
    mandates,
    executions,
    events,
    eventId,
    hasher,
    mandateAuthorization: signer(),
  });
  return { published, service, quotes, sessions, mandates, executions, events, adapter };
}

/** Session -> Quote -> issued active Mandate, ready to execute. */
async function mandated(suffix = '1') {
  const context = await harness();
  const session = await context.service.createCommerceSession({
    merchantId: context.published.merchant_id,
    contractId: context.published.contract_id,
    contractVersion: context.published.version,
    contractHash: context.published.contract_hash,
    intent: 'Book one night',
    inputs: { nights: 1 },
    sessionId: `session:exec:${suffix}`,
    quoteId: `quote:exec:${suffix}`,
    operationKey: `create:session:exec:${suffix}`,
    now: T0,
  });
  assert.equal(session.session.state, 'open');
  const issued = await context.service.issueMandate({
    merchantId: context.published.merchant_id,
    sessionId: session.session.session_id,
    mandateId: `mandate:exec:${suffix}`,
    ttlSeconds: 900,
    operationKey: `issue:mandate:exec:${suffix}`,
    now: T0 + 1_000,
  });
  assert.equal(issued.mandate.status, 'active');
  return {
    ...context,
    merchantId: context.published.merchant_id,
    sessionId: session.session.session_id,
    mandateId: issued.mandate.body.mandate_id,
    mandate: issued.mandate,
  };
}

describe('execution reservation', () => {
  it('reserves a pending attempt bound to the exact Session, Quote, Mandate and total', async () => {
    const ctx = await mandated();
    const reserved = await ctx.service.reserveExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:1',
      adapterId: 'scripted',
      operationKey: 'exec:op:1',
      now: T0 + 2_000,
    });

    assert.equal(reserved.execution.state, 'pending');
    assert.equal(reserved.execution.session_id, ctx.sessionId);
    assert.equal(reserved.execution.mandate_id, ctx.mandateId);
    assert.equal(reserved.execution.quote_id, ctx.mandate.body.quote_id);
    assert.equal(reserved.execution.contract_hash, ctx.mandate.body.contract_hash);
    assert.deepEqual(reserved.execution.total, ctx.mandate.body.total);
    assert.equal(reserved.replayed, false);
  });

  it('persists the attempt before any dispatch and emits execution_requested', async () => {
    const ctx = await mandated();
    await ctx.service.reserveExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:1',
      adapterId: 'scripted',
      operationKey: 'exec:op:1',
      now: T0 + 2_000,
    });

    // Durable before the adapter has been touched at all.
    assert.equal(ctx.adapter.executeCalls, 0);
    const stored = await ctx.executions.getExecution(ctx.merchantId, 'exec:1');
    assert.equal(stored?.state, 'pending');

    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    const requested = timeline.filter((event) => event.type === 'execution_requested');
    assert.equal(requested.length, 1);
    assert.equal(requested[0]?.mandate_id, ctx.mandateId);
    assert.equal(requested[0]?.quote_id, ctx.mandate.body.quote_id);
    assert.equal(requested[0]?.payload['execution_attempt_id'], 'exec:1');
  });

  it('leaves the Mandate active while the attempt is only reserved', async () => {
    const ctx = await mandated();
    await ctx.service.reserveExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:1',
      adapterId: 'scripted',
      operationKey: 'exec:op:1',
      now: T0 + 2_000,
    });
    const mandate = await ctx.mandates.getMandate(ctx.merchantId, ctx.mandateId);
    assert.equal(mandate?.status, 'active');
  });

  it('replays the same operation key without creating a second attempt', async () => {
    const ctx = await mandated();
    const request = {
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:1',
      adapterId: 'scripted',
      operationKey: 'exec:op:1',
      now: T0 + 2_000,
    };
    const first = await ctx.service.reserveExecution(request);
    const second = await ctx.service.reserveExecution(request);

    assert.equal(second.replayed, true);
    assert.deepEqual(second.execution, first.execution);
    assert.equal((await ctx.executions.listSessionExecutions(ctx.merchantId, ctx.sessionId)).length, 1);
  });

  it('refuses a second attempt while one is already pending', async () => {
    const ctx = await mandated();
    await ctx.service.reserveExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:1',
      adapterId: 'scripted',
      operationKey: 'exec:op:1',
      now: T0 + 2_000,
    });

    await assert.rejects(
      ctx.service.reserveExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: ctx.mandateId,
        executionAttemptId: 'exec:2',
        adapterId: 'scripted',
        operationKey: 'exec:op:2',
        now: T0 + 3_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_OPEN_CONFLICT',
    );
  });

  it('rejects a consumed, revoked or expired Mandate', async () => {
    const consumedCtx = await mandated('c');
    await consumedCtx.service.consumeMandate({
      merchantId: consumedCtx.merchantId,
      sessionId: consumedCtx.sessionId,
      mandateId: consumedCtx.mandateId,
      operationKey: 'consume:direct',
      now: T0 + 2_000,
    });
    await assert.rejects(
      consumedCtx.service.reserveExecution({
        merchantId: consumedCtx.merchantId,
        sessionId: consumedCtx.sessionId,
        mandateId: consumedCtx.mandateId,
        executionAttemptId: 'exec:1',
        adapterId: 'scripted',
        operationKey: 'exec:op:1',
        now: T0 + 3_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_NOT_ACTIVE',
    );

    const revokedCtx = await mandated('r');
    await revokedCtx.service.revokeMandate({
      merchantId: revokedCtx.merchantId,
      sessionId: revokedCtx.sessionId,
      mandateId: revokedCtx.mandateId,
      operationKey: 'revoke:direct',
      now: T0 + 2_000,
    });
    await assert.rejects(
      revokedCtx.service.reserveExecution({
        merchantId: revokedCtx.merchantId,
        sessionId: revokedCtx.sessionId,
        mandateId: revokedCtx.mandateId,
        executionAttemptId: 'exec:1',
        adapterId: 'scripted',
        operationKey: 'exec:op:1',
        now: T0 + 3_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_NOT_ACTIVE',
    );

    const expiredCtx = await mandated('e');
    await assert.rejects(
      expiredCtx.service.reserveExecution({
        merchantId: expiredCtx.merchantId,
        sessionId: expiredCtx.sessionId,
        mandateId: expiredCtx.mandateId,
        executionAttemptId: 'exec:1',
        adapterId: 'scripted',
        operationKey: 'exec:op:1',
        // Past the 900s TTL.
        now: T0 + 1_000 + 901_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_NOT_ACTIVE',
    );
  });

  it('rejects a Mandate outside the requested Session and an unknown Mandate', async () => {
    const ctx = await mandated();
    await assert.rejects(
      ctx.service.reserveExecution({
        merchantId: ctx.merchantId,
        sessionId: 'session:other',
        mandateId: ctx.mandateId,
        executionAttemptId: 'exec:1',
        adapterId: 'scripted',
        operationKey: 'exec:op:1',
        now: T0 + 2_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_BINDING_MISMATCH',
    );
    await assert.rejects(
      ctx.service.reserveExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: 'mandate:missing',
        executionAttemptId: 'exec:1',
        adapterId: 'scripted',
        operationKey: 'exec:op:1',
        now: T0 + 2_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'MANDATE_NOT_FOUND',
    );
  });

  it('fails closed when no execution repository is configured', async () => {
    const base = await hashedLodgingContract();
    const published = { ...base, status: 'published' as const };
    const service = new OpenCommerceService({
      contracts: new InMemoryContractRepository(published),
      quotes: new InMemoryQuoteRepository(),
      sessions: new InMemorySessionRepository(),
      mandates: new InMemoryMandateRepository(),
      events: new InMemoryEventRepository(),
      eventId,
      hasher,
      mandateAuthorization: signer(),
    });
    await assert.rejects(
      service.reserveExecution({
        merchantId: published.merchant_id,
        sessionId: 'session:1',
        mandateId: 'mandate:1',
        executionAttemptId: 'exec:1',
        adapterId: 'scripted',
        operationKey: 'exec:op:1',
        now: T0,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_AUTHORITY_UNAVAILABLE',
    );
  });
});

async function reserveThen(suffix = '1') {
  const ctx = await mandated(suffix);
  const reserved = await ctx.service.reserveExecution({
    merchantId: ctx.merchantId,
    sessionId: ctx.sessionId,
    mandateId: ctx.mandateId,
    executionAttemptId: `exec:${suffix}`,
    adapterId: 'scripted',
    operationKey: `exec:op:${suffix}`,
    now: T0 + 2_000,
  });
  return { ...ctx, attemptId: reserved.execution.execution_attempt_id, reserved };
}

describe('execution finalization', () => {
  it('consumes the Mandate exactly once on success', async () => {
    const ctx = await reserveThen();
    const done = await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: SUCCESS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    assert.equal(done.execution.state, 'succeeded');
    assert.equal(done.execution.provider_reference, 'provider:ok');
    assert.equal(done.mandate?.status, 'consumed');
    const mandate = await ctx.mandates.getMandate(ctx.merchantId, ctx.mandateId);
    assert.equal(mandate?.status, 'consumed');

    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.equal(timeline.filter((event) => event.type === 'mandate_consumed').length, 1);
    assert.equal(timeline.filter((event) => event.type === 'execution_succeeded').length, 1);
  });

  it('consumes the Mandate at the actual finalize instant, not the reservation instant', async () => {
    const ctx = await reserveThen();
    const done = await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: SUCCESS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });
    // Durable history must reflect when consumption was actually decided.
    assert.equal(done.mandate?.consumed_at, new Date(T0 + 4_000).toISOString());
    assert.notEqual(done.mandate?.consumed_at, ctx.reserved.execution.created_at);

    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    const consumedEvent = timeline.find((event) => event.type === 'mandate_consumed');
    assert.equal(consumedEvent?.occurred_at, done.mandate?.consumed_at);
  });

  it('finalizes successfully and consumes the Mandate after its nominal TTL has elapsed', async () => {
    const context = await harness();
    const session = await context.service.createCommerceSession({
      merchantId: context.published.merchant_id,
      contractId: context.published.contract_id,
      contractVersion: context.published.version,
      contractHash: context.published.contract_hash,
      intent: 'Book one night',
      inputs: { nights: 1 },
      sessionId: 'session:exec:ttl',
      quoteId: 'quote:exec:ttl',
      operationKey: 'create:session:exec:ttl',
      now: T0,
    });
    const issued = await context.service.issueMandate({
      merchantId: context.published.merchant_id,
      sessionId: session.session.session_id,
      mandateId: 'mandate:exec:ttl',
      // Shortest legal TTL: expires two seconds after issuance.
      ttlSeconds: 2,
      operationKey: 'issue:mandate:exec:ttl',
      now: T0 + 1_000,
    });
    const mandateExpiresAt = Date.parse(issued.mandate.body.expires_at);
    assert.equal(mandateExpiresAt, T0 + 3_000);

    // Reserved one second before expiry: reservation-time eligibility is valid.
    const reserveAt = T0 + 2_000;
    assert.ok(reserveAt < mandateExpiresAt);
    const reserved = await context.service.reserveExecution({
      merchantId: context.published.merchant_id,
      sessionId: session.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      executionAttemptId: 'exec:ttl:1',
      adapterId: 'scripted',
      operationKey: 'exec:op:ttl',
      now: reserveAt,
    });
    assert.equal(reserved.execution.state, 'pending');

    // A concurrent NEW reservation attempt against the same Mandate is refused —
    // the Mandate is locked by the open attempt, independent of TTL.
    await assert.rejects(
      context.service.reserveExecution({
        merchantId: context.published.merchant_id,
        sessionId: session.session.session_id,
        mandateId: issued.mandate.body.mandate_id,
        executionAttemptId: 'exec:ttl:blocked',
        adapterId: 'scripted',
        operationKey: 'exec:op:ttl:blocked',
        now: reserveAt + 500,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_OPEN_CONFLICT',
    );

    // Finalize arrives well after the Mandate's nominal expiry — the attempt
    // that was legitimately reserved still carries the authorization forward.
    const finalizeAt = mandateExpiresAt + 60_000;
    assert.ok(finalizeAt > mandateExpiresAt);
    const done = await context.service.finalizeExecution({
      merchantId: context.published.merchant_id,
      sessionId: session.session.session_id,
      mandateId: issued.mandate.body.mandate_id,
      executionAttemptId: 'exec:ttl:1',
      outcome: SUCCESS,
      operationKey: 'exec:op:ttl',
      now: finalizeAt,
    });

    assert.equal(done.execution.state, 'succeeded');
    assert.equal(done.mandate?.status, 'consumed');
    // Stamped at the real finalize instant, not reservation and not expiry.
    assert.equal(done.mandate?.consumed_at, new Date(finalizeAt).toISOString());
    assert.notEqual(done.mandate?.consumed_at, reserved.execution.created_at);

    const mandate = await context.mandates.getMandate(context.published.merchant_id, issued.mandate.body.mandate_id);
    assert.equal(mandate?.status, 'consumed');
  });

  it('records a definite failure without touching the Mandate', async () => {
    const ctx = await reserveThen();
    const done = await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: DEFINITE_FAILURE,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    assert.equal(done.execution.state, 'failed');
    assert.equal(done.execution.failure_code, 'card_declined');
    assert.equal(done.mandate, undefined);
    const mandate = await ctx.mandates.getMandate(ctx.merchantId, ctx.mandateId);
    assert.equal(mandate?.status, 'active');
    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.equal(timeline.filter((event) => event.type === 'mandate_consumed').length, 0);
    assert.equal(timeline.filter((event) => event.type === 'execution_failed').length, 1);
  });

  it('records an ambiguous outcome as in_doubt, never failed, and leaves the Mandate active', async () => {
    const ctx = await reserveThen();
    const done = await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: AMBIGUOUS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    assert.equal(done.execution.state, 'in_doubt');
    assert.notEqual(done.execution.state, 'failed');
    assert.equal(done.mandate, undefined);
    const mandate = await ctx.mandates.getMandate(ctx.merchantId, ctx.mandateId);
    assert.equal(mandate?.status, 'active');
    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.equal(timeline.filter((event) => event.type === 'execution_in_doubt').length, 1);
  });

  it('allows a brand new attempt after a definite failure', async () => {
    const ctx = await reserveThen();
    await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: DEFINITE_FAILURE,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    const retried = await ctx.service.reserveExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:retry',
      adapterId: 'scripted',
      operationKey: 'exec:op:retry',
      now: T0 + 5_000,
    });
    assert.equal(retried.execution.state, 'pending');
    assert.notEqual(retried.execution.execution_attempt_id, ctx.attemptId);
  });

  it('BLOCKS a new attempt while the previous one is in doubt', async () => {
    const ctx = await reserveThen();
    await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: AMBIGUOUS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    await assert.rejects(
      ctx.service.reserveExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: ctx.mandateId,
        executionAttemptId: 'exec:retry',
        adapterId: 'scripted',
        operationKey: 'exec:op:retry',
        now: T0 + 5_000,
      }),
      (error) => error instanceof ApplicationServiceError &&
        error.code === 'EXECUTION_OPEN_CONFLICT' &&
        error.details?.['state'] === 'in_doubt',
    );
  });

  it('is idempotent once terminal and never consumes twice', async () => {
    const ctx = await reserveThen();
    const request = {
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: SUCCESS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    };
    const first = await ctx.service.finalizeExecution(request);
    const second = await ctx.service.finalizeExecution(request);

    assert.equal(second.replayed, true);
    assert.deepEqual(second.execution, first.execution);
    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.equal(timeline.filter((event) => event.type === 'mandate_consumed').length, 1);
    assert.equal(timeline.filter((event) => event.type === 'execution_succeeded').length, 1);
  });

  it('refuses to finalize an in_doubt attempt, directing it to reconciliation', async () => {
    const ctx = await reserveThen();
    await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: AMBIGUOUS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    await assert.rejects(
      ctx.service.finalizeExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: ctx.mandateId,
        executionAttemptId: ctx.attemptId,
        outcome: SUCCESS,
        operationKey: 'exec:op:again',
        now: T0 + 5_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_NOT_PENDING',
    );
  });

  it('rejects an attempt outside the requested Session or Mandate', async () => {
    const ctx = await reserveThen();
    await assert.rejects(
      ctx.service.finalizeExecution({
        merchantId: ctx.merchantId,
        sessionId: 'session:other',
        mandateId: ctx.mandateId,
        executionAttemptId: ctx.attemptId,
        outcome: SUCCESS,
        operationKey: 'exec:op:1',
        now: T0 + 4_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_BINDING_MISMATCH',
    );
    await assert.rejects(
      ctx.service.finalizeExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: ctx.mandateId,
        executionAttemptId: 'exec:missing',
        outcome: SUCCESS,
        operationKey: 'exec:op:1',
        now: T0 + 4_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_NOT_FOUND',
    );
  });
});

describe('execution reconciliation', () => {
  async function doubted(suffix = '1') {
    const ctx = await reserveThen(suffix);
    await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: AMBIGUOUS,
      operationKey: `exec:op:${suffix}`,
      now: T0 + 4_000,
    });
    return ctx;
  }

  it('resolves to succeeded and consumes the Mandate exactly once', async () => {
    const ctx = await doubted();
    const done = await ctx.service.reconcileExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: SUCCESS,
      operationKey: 'reconcile:op:1',
      now: T0 + 6_000,
    });

    assert.equal(done.execution.state, 'succeeded');
    assert.equal(done.execution.reconcile_count, 1);
    assert.equal(done.mandate?.status, 'consumed');
    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.equal(timeline.filter((event) => event.type === 'mandate_consumed').length, 1);
    const recovered = timeline.filter((event) => event.type === 'execution_recovered');
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0]?.payload['resolved_state'], 'succeeded');
  });

  it('resolves to failed, leaves the Mandate active and unblocks a retry', async () => {
    const ctx = await doubted();
    const done = await ctx.service.reconcileExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: { status: 'failed', failure_code: 'not_found', failure_reason: 'No provider record' },
      operationKey: 'reconcile:op:1',
      now: T0 + 6_000,
    });

    assert.equal(done.execution.state, 'failed');
    assert.equal(done.execution.reconcile_count, 1);
    assert.equal(done.mandate, undefined);
    assert.equal((await ctx.mandates.getMandate(ctx.merchantId, ctx.mandateId))?.status, 'active');

    const retried = await ctx.service.reserveExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: 'exec:after-reconcile',
      adapterId: 'scripted',
      operationKey: 'exec:op:after-reconcile',
      now: T0 + 7_000,
    });
    assert.equal(retried.execution.state, 'pending');
  });

  it('stays in doubt and keeps blocking when the provider still cannot confirm', async () => {
    const ctx = await doubted();
    const done = await ctx.service.reconcileExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: { status: 'in_doubt', failure_code: 'unknown', failure_reason: 'Still pending upstream' },
      operationKey: 'reconcile:op:1',
      now: T0 + 6_000,
    });

    assert.equal(done.execution.state, 'in_doubt');
    assert.equal(done.execution.reconcile_count, 1);
    assert.equal((await ctx.mandates.getMandate(ctx.merchantId, ctx.mandateId))?.status, 'active');
    await assert.rejects(
      ctx.service.reserveExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: ctx.mandateId,
        executionAttemptId: 'exec:blocked',
        adapterId: 'scripted',
        operationKey: 'exec:op:blocked',
        now: T0 + 7_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_OPEN_CONFLICT',
    );
  });

  it('refuses to reconcile an attempt that is not in doubt', async () => {
    const ctx = await reserveThen();
    await assert.rejects(
      ctx.service.reconcileExecution({
        merchantId: ctx.merchantId,
        sessionId: ctx.sessionId,
        mandateId: ctx.mandateId,
        executionAttemptId: ctx.attemptId,
        outcome: SUCCESS,
        operationKey: 'reconcile:op:1',
        now: T0 + 6_000,
      }),
      (error) => error instanceof ApplicationServiceError && error.code === 'EXECUTION_NOT_IN_DOUBT',
    );
  });

  it('is idempotent once the attempt has been resolved', async () => {
    const ctx = await doubted();
    const request = {
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: SUCCESS,
      operationKey: 'reconcile:op:1',
      now: T0 + 6_000,
    };
    const first = await ctx.service.reconcileExecution(request);
    const second = await ctx.service.reconcileExecution(request);

    assert.equal(second.replayed, true);
    assert.deepEqual(second.execution, first.execution);
    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.equal(timeline.filter((event) => event.type === 'mandate_consumed').length, 1);
  });
});

describe('scripted adapter provider idempotency', () => {
  it('returns the same outcome for a repeated execution_attempt_id', async () => {
    const adapter = new ScriptedExecutionAdapter(SUCCESS);
    const request = {
      execution_attempt_id: 'exec:1',
      merchant_id: 'acme',
      session_id: 'session:1',
      quote_id: 'quote:1',
      mandate_id: 'mandate:1',
      amount_minor: 2500,
      currency: 'INR',
    };
    const first = await adapter.execute(request);
    adapter.setExecuteOutcome(DEFINITE_FAILURE);
    const second = await adapter.execute(request);
    assert.deepEqual(second, first);
    assert.deepEqual(await adapter.reconcile(request), first);
  });
});

describe('execution trace projection', () => {
  it('orders the full intent-to-execution trace on the Session timeline', async () => {
    const ctx = await reserveThen();
    await ctx.service.finalizeExecution({
      merchantId: ctx.merchantId,
      sessionId: ctx.sessionId,
      mandateId: ctx.mandateId,
      executionAttemptId: ctx.attemptId,
      outcome: SUCCESS,
      operationKey: 'exec:op:1',
      now: T0 + 4_000,
    });

    const timeline = await ctx.events.listSessionEvents(ctx.merchantId, ctx.sessionId);
    assert.deepEqual(timeline.map((event) => event.type), [
      'intent_received',
      'inputs_updated',
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
      'quote_approved',
      'mandate_issued',
      'execution_requested',
      'mandate_consumed',
      'execution_succeeded',
    ]);
    for (const event of timeline.filter((item) => item.type.startsWith('execution_'))) {
      assert.equal(event.session_id, ctx.sessionId);
      assert.equal(event.mandate_id, ctx.mandateId);
      assert.equal(event.quote_id, ctx.mandate.body.quote_id);
    }
  });
});
