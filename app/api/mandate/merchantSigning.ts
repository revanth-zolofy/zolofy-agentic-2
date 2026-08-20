import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import {
  canonicalize,
  createMandateBody,
  type MandateAuthorizationVerifier,
  type MandateBody,
} from '../../../packages/opencommerce-core/src/index.ts';

const DEMO_UNSIGNED = 'demo-unsigned-mandate';
const CORE_MANDATE_CONTEXT = 'opencommerce-core-mandate-v1';

function isProductionNodeEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

/**
 * Reads MERCHANT_PRIVATE_KEY from the server environment (never exposed to the client).
 * Normalizes literal \\n from env dashboards and optional wrapping quotes.
 */
export function normalizeMerchantPrivateKeyFromEnv(): string | null {
  const raw = process.env.MERCHANT_PRIVATE_KEY;
  if (raw === undefined || raw === null) return null;
  let s = String(raw).trim();
  if (s === '') return null;
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  s = s
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  return s === '' ? null : s;
}

export type MerchantKeyDiagnostics = {
  key_env_present: boolean;
  key_nonempty_after_normalize: boolean;
  pem_starts_begin_private_key: boolean;
  pem_starts_begin_rsa_private_key: boolean;
  pem_parses_as_private_key: boolean;
  node_env: string | null;
  vercel_env: string | null;
};

/**
 * Safe diagnostics only — never reads or logs key material.
 */
export function getMerchantKeyDiagnostics(): MerchantKeyDiagnostics {
  const rawExists =
    process.env.MERCHANT_PRIVATE_KEY !== undefined &&
    process.env.MERCHANT_PRIVATE_KEY !== '';
  const pem = normalizeMerchantPrivateKeyFromEnv();
  const nonempty = pem !== null && pem.length > 0;
  let parses = false;
  if (nonempty && pem) {
    try {
      createPrivateKey({ key: pem, format: 'pem' });
      parses = true;
    } catch {
      parses = false;
    }
  }
  return {
    key_env_present: rawExists,
    key_nonempty_after_normalize: nonempty,
    pem_starts_begin_private_key: nonempty
      ? pem!.includes('-----BEGIN PRIVATE KEY-----')
      : false,
    pem_starts_begin_rsa_private_key: nonempty
      ? pem!.includes('-----BEGIN RSA PRIVATE KEY-----')
      : false,
    pem_parses_as_private_key: parses,
    node_env: process.env.NODE_ENV ?? null,
    vercel_env: process.env.VERCEL_ENV ?? null,
  };
}

export function logMerchantKeyDiagnostics(context: string): void {
  console.log(
    JSON.stringify({
      tags: ['zolofy', 'mandate', 'merchant-key'],
      context,
      ...getMerchantKeyDiagnostics(),
    })
  );
}

function loadRsaPrivateKeyForRs256(pem: string): KeyObject {
  try {
    return createPrivateKey({ key: pem, format: 'pem' });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`MERCHANT_PRIVATE_KEY is not a valid PEM private key: ${msg}`);
  }
}

function requireRsaPrivateKeyForCore(): KeyObject {
  const pem = normalizeMerchantPrivateKeyFromEnv();
  if (!pem) {
    throw new Error('MERCHANT_PRIVATE_KEY is not configured; Core Mandates require RS256 authorization');
  }
  return loadRsaPrivateKeyForRs256(pem);
}

function coreMandateDigest(body: MandateBody): string {
  return `sha256:${createHash('sha256').update(canonicalize(createMandateBody(body))).digest('hex')}`;
}

export type SignMerchantMandateArgs = {
  context: string;
  mandateId: string;
  digestHex: string;
  amountMinor: number;
  currency: string;
  issuedAtSec: number;
  expiresAtSec: number;
};

/**
 * Returns RS256 JWT over the mandate digest, or demo placeholder in development when
 * the key is missing or invalid. In production always returns a real JWT or throws.
 */
export async function signMerchantMandateJwt(
  args: SignMerchantMandateArgs
): Promise<string> {
  logMerchantKeyDiagnostics(args.context);

  const pem = normalizeMerchantPrivateKeyFromEnv();
  const prod = isProductionNodeEnv();

  if (!pem) {
    if (prod) {
      throw new Error(
        'MERCHANT_PRIVATE_KEY is not configured; unsigned mandates are not allowed in production'
      );
    }
    console.warn(
      `[${args.context}] MERCHANT_PRIVATE_KEY not set — using ${DEMO_UNSIGNED}`
    );
    return DEMO_UNSIGNED;
  }

  try {
    const privateKey = loadRsaPrivateKeyForRs256(pem);
    return await new SignJWT({
      mandate_id: args.mandateId,
      mandate_sha256: args.digestHex,
      amount_minor: args.amountMinor,
      currency: args.currency,
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuedAt(args.issuedAtSec)
      .setExpirationTime(args.expiresAtSec)
      .setSubject(args.mandateId)
      .sign(privateKey);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (prod) {
      throw new Error(`Merchant mandate signing failed: ${msg}`);
    }
    console.warn(
      `[${args.context}] mandate signing failed, using demo fallback:`,
      msg
    );
    return DEMO_UNSIGNED;
  }
}

export async function signCoreMandateJwt(body: MandateBody, bodyDigest: string): Promise<string> {
  const normalized = createMandateBody(body);
  const recalculated = coreMandateDigest(normalized);
  if (recalculated !== bodyDigest) {
    throw new Error('Core Mandate body digest mismatch before signing');
  }
  const privateKey = requireRsaPrivateKeyForCore();
  const issuedAtSec = Math.floor(Date.parse(normalized.issued_at) / 1_000);
  const expiresAtSec = Math.floor(Date.parse(normalized.expires_at) / 1_000);
  return new SignJWT({
    ctx: CORE_MANDATE_CONTEXT,
    mandate_id: normalized.mandate_id,
    mandate_sha256: bodyDigest,
    session_id: normalized.session_id,
    merchant_id: normalized.merchant_id,
    contract_id: normalized.contract_id,
    contract_version: normalized.contract_version,
    contract_hash: normalized.contract_hash,
    quote_id: normalized.quote_id,
    amount_minor: normalized.total.amount_minor,
    currency: normalized.total.currency,
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuedAt(issuedAtSec)
    .setExpirationTime(expiresAtSec)
    .setSubject(normalized.mandate_id)
    .setJti(normalized.mandate_id)
    .sign(privateKey);
}

export async function verifyCoreMandateJwt(
  body: MandateBody,
  bodyDigest: string,
  authorization: string,
): Promise<boolean> {
  const normalized = createMandateBody(body);
  const recalculated = coreMandateDigest(normalized);
  if (recalculated !== bodyDigest) return false;
  let privateKey: KeyObject;
  try {
    privateKey = requireRsaPrivateKeyForCore();
  } catch {
    return false;
  }
  try {
    const issuedAtSec = Math.floor(Date.parse(normalized.issued_at) / 1_000);
    const expiresAtSec = Math.floor(Date.parse(normalized.expires_at) / 1_000);
    const { payload, protectedHeader } = await jwtVerify(authorization, createPublicKey(privateKey), {
      algorithms: ['RS256'],
      subject: normalized.mandate_id,
      currentDate: new Date(issuedAtSec * 1_000),
    });
    if (protectedHeader.alg !== 'RS256') return false;
    return payload.ctx === CORE_MANDATE_CONTEXT &&
      payload.jti === normalized.mandate_id &&
      payload.mandate_id === normalized.mandate_id &&
      payload.mandate_sha256 === bodyDigest &&
      payload.session_id === normalized.session_id &&
      payload.merchant_id === normalized.merchant_id &&
      payload.contract_id === normalized.contract_id &&
      payload.contract_version === normalized.contract_version &&
      payload.contract_hash === normalized.contract_hash &&
      payload.quote_id === normalized.quote_id &&
      payload.amount_minor === normalized.total.amount_minor &&
      payload.currency === normalized.total.currency &&
      payload.iat === issuedAtSec &&
      payload.exp === expiresAtSec;
  } catch {
    return false;
  }
}

export const coreMandateJwtAuthority: MandateAuthorizationVerifier = {
  signCoreMandate: signCoreMandateJwt,
  verifyCoreMandate: verifyCoreMandateJwt,
};
