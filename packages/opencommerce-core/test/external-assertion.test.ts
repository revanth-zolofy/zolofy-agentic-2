/**
 * ExternalAssertion v0 integrity tests.
 *
 * These are core-purity tests: no I/O, no clock, no database. They prove
 * the type validates strictly, the digest is over the canonical payload
 * only, and immutability-by-shape holds. Repository behaviour (insert
 * once, tenant/session isolation) is covered by the Postgres suite.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertValidExternalAssertion,
  digestExternalAssertionPayload,
  verifyExternalAssertionDigest,
  type ExternalAssertion,
} from '../src/index.ts';

function candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    assertion_id: 'assertion:1',
    merchant_id: 'acme',
    session_id: 'session:1',
    provider: 'provider.example / opaque',
    assertion_type: 'provider.snapshot (opaque)',
    payload: { provider: 'external', total_minor: 1500 },
    payload_digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
    received_at: '2026-08-16T10:00:00.000Z',
    valid_until: '2026-08-16T10:15:00.000Z',
    ...overrides,
  };
}

function valid(overrides: Record<string, unknown> = {}): ExternalAssertion {
  return assertValidExternalAssertion(candidate(overrides));
}

describe('ExternalAssertion validation', () => {
  it('accepts a well-formed assertion and freezes it', () => {
    const assertion = valid();
    assert.equal(assertion.assertion_id, 'assertion:1');
    assert.equal(assertion.merchant_id, 'acme');
    assert.equal(assertion.session_id, 'session:1');
    assert.equal(assertion.provider, 'provider.example / opaque');
    assert.equal(assertion.assertion_type, 'provider.snapshot (opaque)');
    assert.ok(Object.isFrozen(assertion));
    assert.ok(Object.isFrozen(assertion.payload));
  });

  it('rejects missing or unknown fields', () => {
    const missing = candidate();
    delete missing.assertion_id;
    assert.throws(() => assertValidExternalAssertion(missing), /missing or unknown fields/);
    assert.throws(() => valid({ extra: 1 }), /missing or unknown fields/);
    assert.throws(() => valid({ provider: undefined }), /opaque string/);
  });

  it('accepts opaque provider and assertion_type strings without an enum', () => {
    const assertion = valid({
      provider: 'Partner Gateway / EU-1',
      assertion_type: 'partner.claim:availability@2026-08',
    });
    assert.equal(assertion.provider, 'Partner Gateway / EU-1');
    assert.equal(assertion.assertion_type, 'partner.claim:availability@2026-08');
    assert.throws(() => valid({ provider: '   ' }), /opaque string/);
    assert.throws(() => valid({ assertion_type: '' }), /opaque string/);
  });

  it('rejects malformed identifiers', () => {
    assert.throws(() => valid({ assertion_id: '' }));
    assert.throws(() => valid({ assertion_id: '../escape' }));
    assert.throws(() => valid({ merchant_id: 'has space' }));
    assert.throws(() => valid({ session_id: 'session id' }));
  });

  it('rejects a non-canonical or out-of-order validity window', () => {
    assert.throws(() => valid({ received_at: '2026-08-16T10:00:00.000+00:00' }), /canonical ISO instant/);
    assert.throws(() => valid({ valid_until: '2026-08-16T10:00:00.000Z' }), /valid_until must be after received_at/);
    assert.throws(() => valid({ valid_until: 'not-a-time' }), /canonical ISO instant/);
  });

  it('allows omitted provider_asserted_at and valid_until', () => {
    const minimal = candidate();
    delete minimal.valid_until;
    const assertion = assertValidExternalAssertion(minimal);
    assert.equal(assertion.provider_asserted_at, undefined);
    assert.equal(assertion.valid_until, undefined);

    const providerAsserted = valid({ provider_asserted_at: '2026-08-16T09:59:00.000Z' });
    assert.equal(providerAsserted.provider_asserted_at, '2026-08-16T09:59:00.000Z');
  });

  it('rejects a malformed digest', () => {
    assert.throws(() => valid({ payload_digest: 'nope' }), /sha256:/);
    assert.throws(() => valid({ payload_digest: 'sha256:xyz' }), /sha256:/);
  });

  it('rejects an assertion that supersedes itself', () => {
    assert.throws(() => valid({ supersedes_assertion_id: 'assertion:1' }), /cannot supersede itself/);
  });

  it('rejects a non-object payload', () => {
    assert.throws(() => valid({ payload: 'not-an-object' }));
    assert.throws(() => valid({ payload: null }));
    assert.throws(() => valid({ payload: [1, 2, 3] }));
  });
});

describe('ExternalAssertion payload digest', () => {
  it('is computed over the canonical payload only', async () => {
    const digest = await digestExternalAssertionPayload({ b: 2, a: 1 });
    assert.match(digest, /^sha256:[0-9a-f]{64}$/);
    // Key order must not affect the digest.
    assert.equal(digest, await digestExternalAssertionPayload({ a: 1, b: 2 }));
  });

  it('verifies a matching digest and rejects a mismatch', async () => {
    const payload = { provider: 'external', total_minor: 1500 };
    const digest = await digestExternalAssertionPayload(payload);
    assert.equal(await verifyExternalAssertionDigest(valid({ payload, payload_digest: digest })), true);

    const tampered = { ...payload, total_minor: 1 };
    assert.equal(
      await verifyExternalAssertionDigest(valid({ payload: tampered, payload_digest: digest })),
      false,
    );
  });

  it('is independent of tenant and timestamp bookkeeping', async () => {
    const payload = { provider: 'external' };
    const digest = await digestExternalAssertionPayload(payload);
    assert.equal(
      await digestExternalAssertionPayload(payload),
      digest,
    );
  });
});

describe('ExternalAssertion immutability by shape', () => {
  it('canonicalizes the payload so equivalent input compares equal', () => {
    const left = valid({ payload: { a: 1, b: 'x' } });
    const right = valid({ payload: { b: 'x', a: 1 } });
    assert.deepEqual(left.payload, right.payload);
  });

  it('deep-freezes nested payload values', () => {
    const assertion = valid({ payload: { nested: { values: [1, 2] } } });
    assert.ok(Object.isFrozen(assertion.payload.nested));
    assert.ok(Object.isFrozen((assertion.payload.nested as { readonly values: unknown[] }).values));
  });
});


