import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ContractValidationError,
  assertValidExecutionAttempt,
  doubtExecutionAttempt,
  failExecutionAttempt,
  isOpenExecutionState,
  isTerminalExecutionState,
  reserveExecutionAttempt,
  succeedExecutionAttempt,
  type ExecutionAttempt,
} from '../src/index.ts';

const NOW = Date.parse('2026-08-16T10:00:00.000Z');
const HASH = `sha256:${'a'.repeat(64)}`;

function reserved(overrides: Record<string, unknown> = {}): ExecutionAttempt {
  return reserveExecutionAttempt({
    executionAttemptId: 'exec:1',
    merchantId: 'acme',
    sessionId: 'session:1',
    quoteId: 'quote:1',
    mandateId: 'mandate:1',
    contractId: 'contract:1',
    contractVersion: 1,
    contractHash: HASH,
    adapterId: 'mock',
    total: { amount_minor: 2500, currency: 'INR' },
    now: NOW,
    ...overrides,
  } as Parameters<typeof reserveExecutionAttempt>[0]);
}

describe('execution attempt reservation', () => {
  it('reserves a pending attempt carrying its exact bindings', () => {
    const attempt = reserved();
    assert.equal(attempt.state, 'pending');
    assert.equal(attempt.execution_attempt_id, 'exec:1');
    assert.equal(attempt.mandate_id, 'mandate:1');
    assert.equal(attempt.session_id, 'session:1');
    assert.equal(attempt.quote_id, 'quote:1');
    assert.equal(attempt.contract_hash, HASH);
    assert.equal(attempt.adapter_id, 'mock');
    assert.deepEqual(attempt.total, { amount_minor: 2500, currency: 'INR' });
    assert.equal(attempt.reconcile_count, 0);
    assert.equal(attempt.created_at, '2026-08-16T10:00:00.000Z');
    assert.equal(attempt.updated_at, attempt.created_at);
  });

  it('freezes the attempt and its money', () => {
    const attempt = reserved();
    assert.ok(Object.isFrozen(attempt));
    assert.ok(Object.isFrozen(attempt.total));
  });

  it('carries no outcome detail while pending', () => {
    const attempt = reserved();
    assert.equal(attempt.provider_reference, undefined);
    assert.equal(attempt.failure_code, undefined);
    assert.equal(attempt.failure_reason, undefined);
    assert.equal(attempt.succeeded_at, undefined);
    assert.equal(attempt.failed_at, undefined);
    assert.equal(attempt.in_doubt_at, undefined);
  });

  it('rejects malformed identifiers, hash, money and clock', () => {
    assert.throws(() => reserved({ executionAttemptId: '' }), ContractValidationError);
    assert.throws(() => reserved({ executionAttemptId: '../escape' }), ContractValidationError);
    assert.throws(() => reserved({ mandateId: '' }), ContractValidationError);
    assert.throws(() => reserved({ contractHash: 'sha256:nope' }), ContractValidationError);
    assert.throws(() => reserved({ contractVersion: 0 }), ContractValidationError);
    assert.throws(() => reserved({ adapterId: 'has space' }), ContractValidationError);
    assert.throws(() => reserved({ total: { amount_minor: 1.5, currency: 'INR' } }), ContractValidationError);
    assert.throws(() => reserved({ total: { amount_minor: 10, currency: 'INR', extra: 1 } }), ContractValidationError);
    assert.throws(() => reserved({ now: -1 }), ContractValidationError);
    assert.throws(() => reserved({ now: 1.5 }), ContractValidationError);
  });
});

describe('execution attempt state predicates', () => {
  it('classifies open and terminal states', () => {
    assert.equal(isOpenExecutionState('pending'), true);
    assert.equal(isOpenExecutionState('in_doubt'), true);
    assert.equal(isOpenExecutionState('succeeded'), false);
    assert.equal(isOpenExecutionState('failed'), false);
    assert.equal(isTerminalExecutionState('succeeded'), true);
    assert.equal(isTerminalExecutionState('failed'), true);
    assert.equal(isTerminalExecutionState('pending'), false);
    assert.equal(isTerminalExecutionState('in_doubt'), false);
  });
});

describe('execution attempt transitions from pending', () => {
  it('succeeds with a provider reference', () => {
    const done = succeedExecutionAttempt(reserved(), {
      providerReference: 'provider:abc',
      now: NOW + 1_000,
    });
    assert.equal(done.state, 'succeeded');
    assert.equal(done.provider_reference, 'provider:abc');
    assert.equal(done.succeeded_at, '2026-08-16T10:00:01.000Z');
    assert.equal(done.updated_at, done.succeeded_at);
    assert.equal(done.reconcile_count, 0);
  });

  it('fails definitely with a bounded code and reason', () => {
    const done = failExecutionAttempt(reserved(), {
      failureCode: 'card_declined',
      failureReason: 'Issuer declined the charge',
      now: NOW + 1_000,
    });
    assert.equal(done.state, 'failed');
    assert.equal(done.failure_code, 'card_declined');
    assert.equal(done.failed_at, '2026-08-16T10:00:01.000Z');
    assert.equal(done.updated_at, done.failed_at);
    assert.equal(done.provider_reference, undefined);
    assert.equal(done.reconcile_count, 0);
  });

  it('records an ambiguous outcome as in_doubt, not failed', () => {
    const done = doubtExecutionAttempt(reserved(), {
      failureCode: 'adapter_timeout',
      failureReason: 'No response within the adapter deadline',
      now: NOW + 1_000,
    });
    assert.equal(done.state, 'in_doubt');
    assert.notEqual(done.state, 'failed');
    assert.equal(done.failure_code, 'adapter_timeout');
    assert.equal(done.in_doubt_at, '2026-08-16T10:00:01.000Z');
    assert.equal(done.provider_reference, undefined);
    assert.equal(done.reconcile_count, 0);
  });

  it('rejects malformed failure detail', () => {
    assert.throws(
      () => failExecutionAttempt(reserved(), { failureCode: 'Card Declined', failureReason: 'x', now: NOW }),
      ContractValidationError,
    );
    assert.throws(
      () => failExecutionAttempt(reserved(), { failureCode: 'ok', failureReason: '', now: NOW }),
      ContractValidationError,
    );
    assert.throws(
      () => failExecutionAttempt(reserved(), { failureCode: 'ok', failureReason: 'x'.repeat(1025), now: NOW }),
      ContractValidationError,
    );
  });

  it('refuses to move updated_at backwards', () => {
    assert.throws(
      () => succeedExecutionAttempt(reserved(), { providerReference: 'p', now: NOW - 1 }),
      ContractValidationError,
    );
  });
});

describe('execution attempt reconciliation from in_doubt', () => {
  const doubted = () =>
    doubtExecutionAttempt(reserved(), {
      failureCode: 'adapter_timeout',
      failureReason: 'No response',
      now: NOW + 1_000,
    });

  it('resolves to succeeded and counts the reconciliation', () => {
    const done = succeedExecutionAttempt(doubted(), {
      providerReference: 'provider:abc',
      now: NOW + 2_000,
    });
    assert.equal(done.state, 'succeeded');
    assert.equal(done.reconcile_count, 1);
    assert.equal(done.provider_reference, 'provider:abc');
    // Ambiguity detail is cleared once the truth is known, but the moment is kept.
    assert.equal(done.failure_code, undefined);
    assert.equal(done.failure_reason, undefined);
    assert.equal(done.in_doubt_at, '2026-08-16T10:00:01.000Z');
  });

  it('resolves to failed and counts the reconciliation', () => {
    const done = failExecutionAttempt(doubted(), {
      failureCode: 'not_found',
      failureReason: 'Provider has no record of this idempotency key',
      now: NOW + 2_000,
    });
    assert.equal(done.state, 'failed');
    assert.equal(done.reconcile_count, 1);
    assert.equal(done.failure_code, 'not_found');
    assert.equal(done.in_doubt_at, '2026-08-16T10:00:01.000Z');
  });

  it('stays in_doubt when reconciliation is still ambiguous and retains the original moment', () => {
    const again = doubtExecutionAttempt(doubted(), {
      failureCode: 'still_unknown',
      failureReason: 'Provider cannot confirm yet',
      now: NOW + 5_000,
    });
    assert.equal(again.state, 'in_doubt');
    assert.equal(again.reconcile_count, 1);
    assert.equal(again.in_doubt_at, '2026-08-16T10:00:01.000Z');
    assert.equal(again.updated_at, '2026-08-16T10:00:05.000Z');

    const third = doubtExecutionAttempt(again, {
      failureCode: 'still_unknown',
      failureReason: 'Provider cannot confirm yet',
      now: NOW + 9_000,
    });
    assert.equal(third.reconcile_count, 2);
    assert.equal(third.in_doubt_at, '2026-08-16T10:00:01.000Z');
  });
});

describe('execution attempt terminal immutability', () => {
  it('refuses any transition out of succeeded', () => {
    const done = succeedExecutionAttempt(reserved(), { providerReference: 'p', now: NOW + 1 });
    assert.throws(() => succeedExecutionAttempt(done, { providerReference: 'p2', now: NOW + 2 }), ContractValidationError);
    assert.throws(() => failExecutionAttempt(done, { failureCode: 'x', failureReason: 'y', now: NOW + 2 }), ContractValidationError);
    assert.throws(() => doubtExecutionAttempt(done, { failureCode: 'x', failureReason: 'y', now: NOW + 2 }), ContractValidationError);
  });

  it('refuses any transition out of failed', () => {
    const done = failExecutionAttempt(reserved(), { failureCode: 'x', failureReason: 'y', now: NOW + 1 });
    assert.throws(() => succeedExecutionAttempt(done, { providerReference: 'p', now: NOW + 2 }), ContractValidationError);
    assert.throws(() => failExecutionAttempt(done, { failureCode: 'x', failureReason: 'y', now: NOW + 2 }), ContractValidationError);
    assert.throws(() => doubtExecutionAttempt(done, { failureCode: 'x', failureReason: 'y', now: NOW + 2 }), ContractValidationError);
  });
});

describe('assertValidExecutionAttempt', () => {
  it('accepts and re-freezes a valid attempt', () => {
    const attempt = succeedExecutionAttempt(reserved(), { providerReference: 'p', now: NOW + 1 });
    const reloaded = assertValidExecutionAttempt(JSON.parse(JSON.stringify(attempt)));
    assert.deepEqual(reloaded, attempt);
  });

  it('rejects unknown and missing fields', () => {
    const attempt = reserved();
    assert.throws(
      () => assertValidExecutionAttempt({ ...attempt, sneaky: true }),
      ContractValidationError,
    );
    const { mandate_id: _dropped, ...missing } = attempt;
    assert.throws(() => assertValidExecutionAttempt(missing), ContractValidationError);
  });

  it('rejects hostile shapes and non-objects', () => {
    assert.throws(() => assertValidExecutionAttempt(null), ContractValidationError);
    assert.throws(() => assertValidExecutionAttempt([]), ContractValidationError);
    assert.throws(
      () => assertValidExecutionAttempt(JSON.parse('{"__proto__":{"polluted":true}}')),
      ContractValidationError,
    );
  });

  it('rejects a pending attempt carrying outcome detail', () => {
    const attempt = reserved();
    assert.throws(
      () => assertValidExecutionAttempt({ ...attempt, provider_reference: 'p' }),
      ContractValidationError,
    );
    assert.throws(
      () => assertValidExecutionAttempt({ ...attempt, failure_code: 'x', failure_reason: 'y' }),
      ContractValidationError,
    );
    assert.throws(
      () => assertValidExecutionAttempt({ ...attempt, reconcile_count: 1 }),
      ContractValidationError,
    );
  });

  it('rejects a succeeded attempt without a provider reference', () => {
    const done = succeedExecutionAttempt(reserved(), { providerReference: 'p', now: NOW + 1 });
    const { provider_reference: _dropped, ...broken } = done;
    assert.throws(() => assertValidExecutionAttempt(broken), ContractValidationError);
  });

  it('rejects a succeeded attempt whose updated_at disagrees with succeeded_at', () => {
    const done = succeedExecutionAttempt(reserved(), { providerReference: 'p', now: NOW + 1_000 });
    assert.throws(
      () => assertValidExecutionAttempt({ ...done, updated_at: '2026-08-16T10:00:02.000Z' }),
      ContractValidationError,
    );
  });

  it('rejects a failed attempt without failure detail', () => {
    const done = failExecutionAttempt(reserved(), { failureCode: 'x', failureReason: 'y', now: NOW + 1 });
    const { failure_code: _dropped, ...broken } = done;
    assert.throws(() => assertValidExecutionAttempt(broken), ContractValidationError);
  });

  it('rejects an in_doubt attempt without ambiguity detail', () => {
    const done = doubtExecutionAttempt(reserved(), { failureCode: 'x', failureReason: 'y', now: NOW + 1 });
    const { failure_code: _dropped, ...broken } = done;
    assert.throws(() => assertValidExecutionAttempt(broken), ContractValidationError);
  });

  it('rejects an attempt that both succeeded and failed', () => {
    const done = succeedExecutionAttempt(reserved(), { providerReference: 'p', now: NOW + 1 });
    assert.throws(
      () => assertValidExecutionAttempt({ ...done, failed_at: done.succeeded_at }),
      ContractValidationError,
    );
  });

  it('rejects timestamps before created_at and a backwards updated_at', () => {
    const attempt = reserved();
    assert.throws(
      () => assertValidExecutionAttempt({ ...attempt, updated_at: '2026-08-16T09:59:59.000Z' }),
      ContractValidationError,
    );
    const done = succeedExecutionAttempt(attempt, { providerReference: 'p', now: NOW + 1_000 });
    assert.throws(
      () => assertValidExecutionAttempt({
        ...done,
        succeeded_at: '2026-08-16T09:00:00.000Z',
        updated_at: '2026-08-16T09:00:00.000Z',
      }),
      ContractValidationError,
    );
  });

  it('rejects non-canonical ISO instants', () => {
    const attempt = reserved();
    assert.throws(
      () => assertValidExecutionAttempt({ ...attempt, created_at: '2026-08-16T10:00:00Z' }),
      ContractValidationError,
    );
  });
});
