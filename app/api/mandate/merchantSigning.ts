import { createPrivateKey, type KeyObject } from 'node:crypto';
import { SignJWT } from 'jose';

const DEMO_UNSIGNED = 'demo-unsigned-mandate';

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
