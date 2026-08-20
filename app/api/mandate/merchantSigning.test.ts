import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';

import { SignJWT } from 'jose';
import { canonicalize, createMandateBody, type MandateBody } from '../../../packages/opencommerce-core/src/index.ts';
import {
  signCoreMandateJwt,
  verifyCoreMandateJwt,
} from './merchantSigning.ts';

const body: MandateBody = {
  mandate_id: 'mandate:test:jwt',
  session_id: 'session:test:jwt',
  merchant_id: 'merchant:test',
  contract_id: 'contract:test',
  contract_version: 1,
  contract_hash: `sha256:${'a'.repeat(64)}`,
  quote_id: 'quote:test:jwt',
  total: { amount_minor: 1200, currency: 'USD' },
  issued_at: '2030-08-16T10:00:00.000Z',
  expires_at: '2030-08-16T10:15:00.000Z',
};

const digest = `sha256:${createHash('sha256').update(canonicalize(createMandateBody(body))).digest('hex')}`;

function mandateDigest(value: MandateBody): string {
  return `sha256:${createHash('sha256').update(canonicalize(createMandateBody(value))).digest('hex')}`;
}

function installKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  process.env.MERCHANT_PRIVATE_KEY = pem;
  return pem;
}

afterEach(() => {
  delete process.env.MERCHANT_PRIVATE_KEY;
});

describe('Core mandate RS256 authority', () => {
  it('signs and verifies strict Core claims with an ephemeral key', async () => {
    installKey();
    const token = await signCoreMandateJwt(body, digest);
    assert.equal(await verifyCoreMandateJwt(body, digest, token), true);
    assert.equal(await verifyCoreMandateJwt({ ...body, quote_id: 'quote:tampered' }, digest, token), false);
    assert.equal(await verifyCoreMandateJwt(body, `sha256:${'0'.repeat(64)}`, token), false);
  });

  it('cryptographically verifies exact exp and iat claims without ambient wall-clock expiry', async () => {
    const pem = installKey();
    const pastBody: MandateBody = {
      ...body,
      mandate_id: 'mandate:test:past-jwt',
      issued_at: '2020-01-01T00:00:00.000Z',
      expires_at: '2020-01-01T00:15:00.000Z',
    };
    const pastDigest = mandateDigest(pastBody);
    const token = await signCoreMandateJwt(pastBody, pastDigest);
    assert.equal(await verifyCoreMandateJwt(pastBody, pastDigest, token), true);

    const key = await import('node:crypto').then(({ createPrivateKey }) => createPrivateKey(pem));
    const wrongExp = await new SignJWT({
      ctx: 'opencommerce-core-mandate-v1',
      mandate_id: pastBody.mandate_id,
      mandate_sha256: pastDigest,
      session_id: pastBody.session_id,
      merchant_id: pastBody.merchant_id,
      contract_id: pastBody.contract_id,
      contract_version: pastBody.contract_version,
      contract_hash: pastBody.contract_hash,
      quote_id: pastBody.quote_id,
      amount_minor: pastBody.total.amount_minor,
      currency: pastBody.total.currency,
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setSubject(pastBody.mandate_id)
      .setJti(pastBody.mandate_id)
      .setIssuedAt(Math.floor(Date.parse(pastBody.issued_at) / 1_000))
      .setExpirationTime(Math.floor(Date.parse(pastBody.expires_at) / 1_000) + 1)
      .sign(key);
    assert.equal(await verifyCoreMandateJwt(pastBody, pastDigest, wrongExp), false);

    const wrongIat = await new SignJWT({
      ctx: 'opencommerce-core-mandate-v1',
      mandate_id: pastBody.mandate_id,
      mandate_sha256: pastDigest,
      session_id: pastBody.session_id,
      merchant_id: pastBody.merchant_id,
      contract_id: pastBody.contract_id,
      contract_version: pastBody.contract_version,
      contract_hash: pastBody.contract_hash,
      quote_id: pastBody.quote_id,
      amount_minor: pastBody.total.amount_minor,
      currency: pastBody.total.currency,
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setSubject(pastBody.mandate_id)
      .setJti(pastBody.mandate_id)
      .setIssuedAt(Math.floor(Date.parse(pastBody.issued_at) / 1_000) + 1)
      .setExpirationTime(Math.floor(Date.parse(pastBody.expires_at) / 1_000))
      .sign(key);
    assert.equal(await verifyCoreMandateJwt(pastBody, pastDigest, wrongIat), false);
  });

  it('rejects legacy signing contexts even when RS256 signed by the same key', async () => {
    const pem = installKey();
    const legacy = await new SignJWT({
      ctx: 'legacy-convex-demo',
      mandate_id: body.mandate_id,
      mandate_sha256: digest,
      amount_minor: body.total.amount_minor,
      currency: body.total.currency,
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setSubject(body.mandate_id)
      .setIssuedAt(Math.floor(Date.parse(body.issued_at) / 1_000))
      .setExpirationTime(Math.floor(Date.parse(body.expires_at) / 1_000))
      .sign(await import('node:crypto').then(({ createPrivateKey }) => createPrivateKey(pem)));

    assert.equal(await verifyCoreMandateJwt(body, digest, legacy), false);
  });

  it('fails closed when the key is absent', async () => {
    await assert.rejects(signCoreMandateJwt(body, digest));
    assert.equal(await verifyCoreMandateJwt(body, digest, 'not-a-jwt'), false);
  });
});
