/**
 * ExternalAssertion construction and validation -- pure, zero I/O.
 *
 * Every varying input (ids, timestamps) is injected by the caller, exactly
 * like the other core records. The digest is computed over the canonical
 * payload only -- not over bookkeeping fields -- so the same external claim
 * yields the same digest regardless of when or by which tenant it was
 * recorded.
 */

import { canonicalize } from '../canonical/index.ts';
import { structuralScan } from '../contract/validate.ts';
import { ContractValidationError, issue } from '../errors.ts';
import type { Hasher } from '../ports/hasher.ts';
import { webCryptoHasher } from '../hash/web-crypto-hasher.ts';
import type { ExternalAssertion } from './types.ts';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

const RECORD_KEYS = Object.freeze([
  'assertion_id',
  'merchant_id',
  'session_id',
  'provider',
  'assertion_type',
  'payload',
  'payload_digest',
  'received_at',
  'provider_asserted_at',
  'valid_until',
  'supersedes_assertion_id',
]);

const REQUIRED_KEYS = Object.freeze([
  'assertion_id',
  'merchant_id',
  'session_id',
  'provider',
  'assertion_type',
  'payload',
  'payload_digest',
  'received_at',
]);

export type CreateExternalAssertionOptions = {
  readonly assertionId: string;
  readonly merchantId: string;
  readonly sessionId: string;
  readonly provider: string;
  readonly assertionType: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly receivedAt: string;
  readonly providerAssertedAt?: string;
  readonly validUntil?: string;
  readonly supersedesAssertionId?: string;
};

function fail(path: string, message: string): never {
  throw new ContractValidationError([issue('UNEXPECTED_TYPE', path, message)]);
}

function record(value: unknown, path: string): Record<string, unknown> {
  const issues = structuralScan(value);
  if (issues.length > 0) throw new ContractValidationError(issues);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, `${path || 'value'} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  path: string,
): void {
  const required = new Set(REQUIRED_KEYS);
  const allowed = new Set(RECORD_KEYS);
  const actual = Object.keys(value);
  const hasUnknown = actual.some((key) => !allowed.has(key));
  const hasMissing = [...required].some((key) => !Object.hasOwn(value, key));
  if (hasUnknown || hasMissing) {
    fail(path, `${path || 'ExternalAssertion'} has missing or unknown fields`);
  }
}

function id(value: unknown, path: string, maxLength = 256): string {
  if (typeof value !== 'string' || value.length > maxLength || !SAFE_ID.test(value)) {
    fail(path, `${path} must be a safe identifier`);
  }
  return value;
}

function digest(value: unknown, path: string): string {
  if (typeof value !== 'string' || !DIGEST.test(value)) {
    fail(path, `${path} must be sha256:<64 lowercase hex>`);
  }
  return value;
}

function opaque(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 256) {
    fail(path, `${path} must be a non-empty opaque string of at most 256 characters`);
  }
  return value;
}

function iso(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    fail(path, `${path} must be a non-empty string`);
  }
  const parsed = Date.parse(value);
  if (!Number.isSafeInteger(parsed) || new Date(parsed).toISOString() !== value) {
    fail(path, `${path} must be a canonical ISO instant`);
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function payload(value: unknown): Readonly<Record<string, unknown>> {
  const parsed = record(value, '/payload');
  return deepFreeze(JSON.parse(canonicalize(parsed)) as Record<string, unknown>);
}

function frozen(assertion: ExternalAssertion): ExternalAssertion {
  return Object.freeze({
    ...assertion,
    payload: assertion.payload,
  });
}

/**
 * Validate an ExternalAssertion candidate and return a frozen copy.
 *
 * `payload_digest` is validated for shape here but NOT recomputed: digest
 * verification requires a Hasher and is performed separately (see
 * `verifyExternalAssertionDigest`), matching how contract hashes work.
 */
export function assertValidExternalAssertion(candidate: unknown): ExternalAssertion {
  const value = record(candidate, '');
  exactKeys(value, '');

  const receivedAt = iso(value.received_at, '/received_at');
  const providerAssertedAt = value.provider_asserted_at === undefined
    ? undefined
    : iso(value.provider_asserted_at, '/provider_asserted_at');
  const validUntil = value.valid_until === undefined
    ? undefined
    : iso(value.valid_until, '/valid_until');
  if (validUntil !== undefined && Date.parse(validUntil) <= Date.parse(receivedAt)) {
    fail('/valid_until', 'valid_until must be after received_at');
  }

  const assertionId = id(value.assertion_id, '/assertion_id');
  const supersedes = value.supersedes_assertion_id;
  const supersedesId = supersedes === undefined
    ? undefined
    : id(supersedes, '/supersedes_assertion_id');
  if (supersedesId === assertionId) {
    fail('/supersedes_assertion_id', 'an assertion cannot supersede itself');
  }

  return frozen({
    assertion_id: assertionId,
    merchant_id: id(value.merchant_id, '/merchant_id', 128),
    session_id: id(value.session_id, '/session_id'),
    provider: opaque(value.provider, '/provider'),
    assertion_type: opaque(value.assertion_type, '/assertion_type'),
    payload: payload(value.payload),
    payload_digest: digest(value.payload_digest, '/payload_digest'),
    received_at: receivedAt,
    ...(providerAssertedAt === undefined ? {} : { provider_asserted_at: providerAssertedAt }),
    ...(validUntil === undefined ? {} : { valid_until: validUntil }),
    ...(supersedesId === undefined ? {} : { supersedes_assertion_id: supersedesId }),
  });
}

/** Compute the digest over the canonical payload only. */
export async function digestExternalAssertionPayload(
  payloadValue: Readonly<Record<string, unknown>>,
  hasher: Hasher = webCryptoHasher,
): Promise<string> {
  const encoded = new TextEncoder().encode(canonicalize(payload(payloadValue)));
  return `sha256:${await hasher.sha256Hex(encoded)}`;
}

/** Recompute and compare the stored digest against the stored payload. */
export async function verifyExternalAssertionDigest(
  candidate: unknown,
  hasher: Hasher = webCryptoHasher,
): Promise<boolean> {
  const assertion = assertValidExternalAssertion(candidate);
  const expected = await digestExternalAssertionPayload(assertion.payload, hasher);
  return expected === assertion.payload_digest;
}
