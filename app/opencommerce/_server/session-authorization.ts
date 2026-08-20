/**
 * Buyer authorization grants for Commerce Sessions.
 *
 * A grant is a short-lived, single-use bearer secret handed to the buyer so
 * they can authorize exactly one Session. The server never stores the secret —
 * only its SHA-256 digest — so a database disclosure cannot yield a usable
 * grant.
 *
 * WHAT A GRANT PROVES, AND WHAT IT DOES NOT
 *
 * Redeeming a grant proves that whoever redeemed it held the secret. It does
 * NOT prove a human was present, and it does NOT establish buyer identity: the
 * grant reaches the buyer through the agent, so a dishonest agent could redeem
 * it without ever showing the buyer anything. Treat a redeemed grant as
 * "authorization was presented", never as "the buyer consented". Binding an
 * authorization to a verified human requires out-of-band buyer identity and is
 * deliberately out of scope here.
 *
 * Single use is a property of the store, not of this module: the digest column
 * is cleared when the grant is redeemed, under the same transaction that
 * records the acceptance. Nothing here can enforce that on its own.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Grants are deliberately short-lived; a stale authorization is worthless. */
export const AUTHORIZATION_GRANT_TTL_SECONDS = 900;

const GRANT_PREFIX = 'grant_';
const GRANT_SECRET_BYTES = 32;
/** 32 bytes of base64url, unpadded. */
const GRANT_PATTERN = /^grant_[A-Za-z0-9_-]{43}$/;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

export type SessionAuthorizationGrant = {
  /** The bearer secret. Returned to the caller once and never persisted. */
  readonly grant: string;
  /** `sha256:<64 lowercase hex>` — the only part that may be stored. */
  readonly digest: string;
  readonly issued_at: string;
  readonly expires_at: string;
};

export type GrantRejectionReason = 'malformed' | 'mismatched' | 'expired';

export type GrantVerification =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: GrantRejectionReason };

function isoInstant(ms: number, label: string): string {
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new TypeError(`${label} must be a non-negative integer of milliseconds`);
  }
  return new Date(ms).toISOString();
}

export function isAuthorizationGrant(value: unknown): value is string {
  return typeof value === 'string' && GRANT_PATTERN.test(value);
}

export function isAuthorizationGrantDigest(value: unknown): value is string {
  return typeof value === 'string' && DIGEST_PATTERN.test(value);
}

/**
 * Digest a grant. Format is validated first so a malformed candidate can never
 * be silently hashed into something that looks like a real digest.
 */
export function digestAuthorizationGrant(grant: string): string {
  if (!isAuthorizationGrant(grant)) {
    throw new TypeError('grant must match grant_<43 base64url characters>');
  }
  return `sha256:${createHash('sha256').update(grant, 'utf8').digest('hex')}`;
}

/** Mint a fresh grant. The secret exists in memory here and nowhere else. */
export function createSessionAuthorizationGrant(
  now: number,
  ttlSeconds: number = AUTHORIZATION_GRANT_TTL_SECONDS,
): SessionAuthorizationGrant {
  const issuedAt = isoInstant(now, 'now');
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) {
    throw new TypeError('ttlSeconds must be a positive integer');
  }
  const grant = `${GRANT_PREFIX}${randomBytes(GRANT_SECRET_BYTES).toString('base64url')}`;
  return Object.freeze({
    grant,
    digest: digestAuthorizationGrant(grant),
    issued_at: issuedAt,
    expires_at: isoInstant(now + ttlSeconds * 1_000, 'expires_at'),
  });
}

/**
 * Verify a presented grant against a stored digest and expiry.
 *
 * The digest comparison runs in constant time, and it runs BEFORE the expiry
 * check on purpose: expiry is only disclosed to a caller who already proved
 * they hold the secret.
 */
export function verifySessionAuthorizationGrant(
  presented: unknown,
  storedDigest: unknown,
  options: { readonly now: number; readonly expiresAt: string },
): GrantVerification {
  if (!isAuthorizationGrant(presented) || !isAuthorizationGrantDigest(storedDigest)) {
    return { valid: false, reason: 'malformed' };
  }

  const presentedDigest = Buffer.from(digestAuthorizationGrant(presented), 'utf8');
  const expectedDigest = Buffer.from(storedDigest, 'utf8');
  // Both are the same fixed-width format, so length can never differ here;
  // the guard exists so a future format change fails closed rather than throwing.
  if (presentedDigest.length !== expectedDigest.length) return { valid: false, reason: 'mismatched' };
  if (!timingSafeEqual(presentedDigest, expectedDigest)) return { valid: false, reason: 'mismatched' };

  const expiresAt = Date.parse(options.expiresAt);
  if (!Number.isSafeInteger(expiresAt)) return { valid: false, reason: 'expired' };
  if (!Number.isSafeInteger(options.now)) return { valid: false, reason: 'expired' };
  if (options.now >= expiresAt) return { valid: false, reason: 'expired' };

  return { valid: true };
}
