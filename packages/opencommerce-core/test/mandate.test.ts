import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertValidMandateRecord,
  consumeMandate,
  createMandateBody,
  createMandateRecord,
  expireMandate,
  revokeMandate,
} from '../src/mandate/index.ts';

const body = createMandateBody({
  mandateId: 'mandate:test:1',
  sessionId: 'session:test:1',
  merchantId: 'merchant:test',
  contractId: 'contract:test',
  contractVersion: 1,
  contractHash: `sha256:${'a'.repeat(64)}`,
  quoteId: 'quote:test:1',
  total: { amount_minor: 1234, currency: 'USD' },
  issuedAt: '2026-08-16T10:00:00.000Z',
  expiresAt: '2026-08-16T10:15:00.000Z',
});

describe('Mandate domain', () => {
  it('creates a frozen strict canonical body and durable active record', () => {
    assert.deepEqual(Object.keys(body), [
      'mandate_id',
      'session_id',
      'merchant_id',
      'contract_id',
      'contract_version',
      'contract_hash',
      'quote_id',
      'total',
      'issued_at',
      'expires_at',
    ]);
    assert.equal(Object.isFrozen(body), true);
    assert.equal(Object.isFrozen(body.total), true);

    const record = createMandateRecord({
      body,
      bodyDigest: `sha256:${'b'.repeat(64)}`,
      merchantAuthorization: 'jwt.test',
    });
    assert.equal(record.status, 'active');
    assert.equal(record.created_at, body.issued_at);
    assert.equal(record.updated_at, body.issued_at);
    assert.equal(record.consumed_at, undefined);
  });

  it('rejects unknown fields, malformed money, bad hashes, and lifecycle mismatches', () => {
    assert.throws(() => assertValidMandateRecord({ ...createMandateRecord({
      body,
      bodyDigest: `sha256:${'b'.repeat(64)}`,
      merchantAuthorization: 'jwt.test',
    }), injected: true }));
    assert.throws(() => createMandateBody({ ...body, contract_hash: `sha256:${'A'.repeat(64)}` }));
    assert.throws(() => createMandateBody({ ...body, total: { amount_minor: 1.5, currency: 'USD' } }));
    assert.throws(() => createMandateBody({ ...body, expires_at: body.issued_at }));
    assert.throws(() => assertValidMandateRecord({
      ...createMandateRecord({
        body,
        bodyDigest: `sha256:${'b'.repeat(64)}`,
        merchantAuthorization: 'jwt.test',
      }),
      status: 'consumed',
    }));
  });

  it('allows only active to terminal lifecycle transitions', () => {
    const active = createMandateRecord({
      body,
      bodyDigest: `sha256:${'b'.repeat(64)}`,
      merchantAuthorization: 'jwt.test',
    });
    const consumed = consumeMandate(active, '2026-08-16T10:01:00.000Z');
    assert.equal(consumed.status, 'consumed');
    assert.equal(consumed.consumed_at, '2026-08-16T10:01:00.000Z');
    assert.throws(() => revokeMandate(consumed, '2026-08-16T10:02:00.000Z'));
    assert.throws(() => expireMandate(consumed, '2026-08-16T10:15:00.000Z'));

    const revoked = revokeMandate(active, '2026-08-16T10:02:00.000Z');
    assert.equal(revoked.status, 'revoked');
    assert.equal(revoked.revoked_at, '2026-08-16T10:02:00.000Z');
  });
});
