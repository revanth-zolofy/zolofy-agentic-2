import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  AUTHORIZATION_GRANT_TTL_SECONDS,
  createSessionAuthorizationGrant,
  digestAuthorizationGrant,
  isAuthorizationGrant,
  isAuthorizationGrantDigest,
  verifySessionAuthorizationGrant,
} from './session-authorization';

const NOW = 1_800_000_000_000;

function mint(now = NOW, ttl = AUTHORIZATION_GRANT_TTL_SECONDS) {
  return createSessionAuthorizationGrant(now, ttl);
}

describe('minting a buyer authorization grant', () => {
  it('produces a prefixed 32-byte base64url secret and its sha-256 digest', () => {
    const minted = mint();
    assert.equal(isAuthorizationGrant(minted.grant), true);
    assert.equal(isAuthorizationGrantDigest(minted.digest), true);
    assert.equal(
      minted.digest,
      `sha256:${createHash('sha256').update(minted.grant, 'utf8').digest('hex')}`,
    );
  });

  it('is short-lived by default', () => {
    const minted = mint();
    assert.equal(minted.issued_at, new Date(NOW).toISOString());
    assert.equal(
      minted.expires_at,
      new Date(NOW + AUTHORIZATION_GRANT_TTL_SECONDS * 1_000).toISOString(),
    );
    assert.equal(AUTHORIZATION_GRANT_TTL_SECONDS, 900);
  });

  it('never repeats a secret', () => {
    const secrets = new Set(Array.from({ length: 200 }, () => mint().grant));
    assert.equal(secrets.size, 200);
  });

  it('rejects a non-positive ttl and a nonsense clock', () => {
    assert.throws(() => mint(NOW, 0), TypeError);
    assert.throws(() => mint(NOW, 1.5), TypeError);
    assert.throws(() => mint(-1), TypeError);
    assert.throws(() => mint(1.5), TypeError);
  });
});

describe('digesting a grant', () => {
  it('is stable for the same secret', () => {
    const minted = mint();
    assert.equal(digestAuthorizationGrant(minted.grant), digestAuthorizationGrant(minted.grant));
  });

  it('refuses to digest anything that is not a well-formed grant', () => {
    for (const candidate of [
      '',
      'grant_',
      'grant_tooshort',
      'nope_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      `grant_${'A'.repeat(44)}`,
      `grant_${'A'.repeat(42)}`,
      `grant_${'+'.repeat(43)}`,
    ]) {
      assert.throws(() => digestAuthorizationGrant(candidate), TypeError, `expected rejection: ${candidate}`);
    }
  });
});

describe('verifying a presented grant', () => {
  it('accepts the exact secret before expiry', () => {
    const minted = mint();
    assert.deepEqual(
      verifySessionAuthorizationGrant(minted.grant, minted.digest, {
        now: NOW + 1_000,
        expiresAt: minted.expires_at,
      }),
      { valid: true },
    );
  });

  it('rejects a different grant against a stored digest', () => {
    const stored = mint();
    const other = mint();
    assert.deepEqual(
      verifySessionAuthorizationGrant(other.grant, stored.digest, {
        now: NOW + 1_000,
        expiresAt: stored.expires_at,
      }),
      { valid: false, reason: 'mismatched' },
    );
  });

  it('rejects a malformed presentation or a malformed stored digest', () => {
    const minted = mint();
    const at = { now: NOW + 1_000, expiresAt: minted.expires_at };
    for (const bad of [undefined, null, 42, '', 'grant_short', {}]) {
      assert.deepEqual(
        verifySessionAuthorizationGrant(bad, minted.digest, at),
        { valid: false, reason: 'malformed' },
      );
    }
    for (const bad of [undefined, null, 'sha256:zz', minted.grant, `sha256:${'A'.repeat(64)}`]) {
      assert.deepEqual(
        verifySessionAuthorizationGrant(minted.grant, bad, at),
        { valid: false, reason: 'malformed' },
      );
    }
  });

  it('rejects the correct secret once it has expired', () => {
    const minted = mint();
    assert.deepEqual(
      verifySessionAuthorizationGrant(minted.grant, minted.digest, {
        now: Date.parse(minted.expires_at),
        expiresAt: minted.expires_at,
      }),
      { valid: false, reason: 'expired' },
    );
    assert.deepEqual(
      verifySessionAuthorizationGrant(minted.grant, minted.digest, {
        now: Date.parse(minted.expires_at) + 1,
        expiresAt: minted.expires_at,
      }),
      { valid: false, reason: 'expired' },
    );
  });

  it('is still valid on the last millisecond before expiry', () => {
    const minted = mint();
    assert.deepEqual(
      verifySessionAuthorizationGrant(minted.grant, minted.digest, {
        now: Date.parse(minted.expires_at) - 1,
        expiresAt: minted.expires_at,
      }),
      { valid: true },
    );
  });

  it('reports a wrong secret as mismatched rather than disclosing expiry', () => {
    const stored = mint();
    const other = mint();
    // Expired AND wrong: the digest check runs first, so expiry is never
    // disclosed to a caller who does not hold the real secret.
    assert.deepEqual(
      verifySessionAuthorizationGrant(other.grant, stored.digest, {
        now: Date.parse(stored.expires_at) + 60_000,
        expiresAt: stored.expires_at,
      }),
      { valid: false, reason: 'mismatched' },
    );
  });

  it('fails closed on an unusable expiry or clock', () => {
    const minted = mint();
    for (const expiresAt of ['', 'not-a-date', 'Invalid Date']) {
      assert.deepEqual(
        verifySessionAuthorizationGrant(minted.grant, minted.digest, { now: NOW, expiresAt }),
        { valid: false, reason: 'expired' },
      );
    }
    assert.deepEqual(
      verifySessionAuthorizationGrant(minted.grant, minted.digest, {
        now: Number.NaN,
        expiresAt: minted.expires_at,
      }),
      { valid: false, reason: 'expired' },
    );
  });
});
