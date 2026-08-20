import { canonicalize } from '../canonical/index.ts';
import { structuralScan } from '../contract/validate.ts';
import { ContractValidationError, issue } from '../errors.ts';
import { isContractHash } from '../hash/index.ts';
import { isMoney, type Money } from '../money/index.ts';
import type { Hasher } from '../ports/hasher.ts';
import { MANDATE_STATUSES, type MandateBody, type MandateRecord, type MandateStatus } from './types.ts';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

const BODY_KEYS = Object.freeze([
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

const RECORD_KEYS = Object.freeze([
  'body',
  'body_digest',
  'merchant_authorization',
  'status',
  'created_at',
  'updated_at',
  'consumed_at',
  'expired_at',
  'revoked_at',
]);

export type CreateMandateBodyOptions = {
  readonly mandateId: string;
  readonly sessionId: string;
  readonly merchantId: string;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly contractHash: string;
  readonly quoteId: string;
  readonly total: Money;
  readonly issuedAt: string;
  readonly expiresAt: string;
};

export type CreateMandateRecordOptions = {
  readonly body: MandateBody;
  readonly bodyDigest: string;
  readonly merchantAuthorization: string;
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
  expected: readonly string[],
  path: string,
  optional: readonly string[] = [],
): void {
  const actual = Object.keys(value).sort();
  const expectedSet = new Set(expected);
  const optionalSet = new Set(optional);
  const hasUnknown = actual.some((key) => !expectedSet.has(key));
  const hasMissing = expected.some((key) => !optionalSet.has(key) && !Object.hasOwn(value, key));
  if (hasUnknown || hasMissing) {
    fail(path, `${path || 'object'} has missing or unknown fields`);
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

function nonEmpty(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, `${path} must be a non-empty string`);
  return value;
}

function iso(value: unknown, path: string): string {
  const candidate = nonEmpty(value, path);
  const parsed = Date.parse(candidate);
  if (!Number.isSafeInteger(parsed) || new Date(parsed).toISOString() !== candidate) {
    fail(path, `${path} must be a canonical ISO instant`);
  }
  return candidate;
}

function total(value: unknown): Money {
  const money = record(value, '/total');
  exactKeys(money, ['amount_minor', 'currency'], '/total');
  if (!isMoney(money)) fail('/total', 'total must be valid money');
  return Object.freeze({ amount_minor: money.amount_minor as number, currency: money.currency as Money['currency'] });
}

function freezeBody(body: MandateBody): MandateBody {
  return Object.freeze({ ...body, total: Object.freeze({ ...body.total }) });
}

function freezeRecord(recordValue: MandateRecord): MandateRecord {
  return Object.freeze({ ...recordValue, body: freezeBody(recordValue.body) });
}

export function createMandateBody(options: CreateMandateBodyOptions | MandateBody): MandateBody {
  const candidate = 'mandate_id' in options
    ? options
    : {
        mandate_id: options.mandateId,
        session_id: options.sessionId,
        merchant_id: options.merchantId,
        contract_id: options.contractId,
        contract_version: options.contractVersion,
        contract_hash: options.contractHash,
        quote_id: options.quoteId,
        total: options.total,
        issued_at: options.issuedAt,
        expires_at: options.expiresAt,
      };
  const value = record(candidate, '');
  exactKeys(value, BODY_KEYS, '');
  const issuedAt = iso(value.issued_at, '/issued_at');
  const expiresAt = iso(value.expires_at, '/expires_at');
  if (Date.parse(expiresAt) <= Date.parse(issuedAt)) {
    fail('/expires_at', 'expires_at must be after issued_at');
  }
  const version = value.contract_version;
  if (!Number.isSafeInteger(version) || Number(version) < 1) {
    fail('/contract_version', 'contract_version must be a positive integer');
  }
  const contractHash = nonEmpty(value.contract_hash, '/contract_hash');
  if (!isContractHash(contractHash)) {
    throw new ContractValidationError([
      issue('INVALID_HASH_FORMAT', '/contract_hash', 'contract_hash must be sha256:<64 lowercase hex>'),
    ]);
  }
  return freezeBody({
    mandate_id: id(value.mandate_id, '/mandate_id'),
    session_id: id(value.session_id, '/session_id'),
    merchant_id: id(value.merchant_id, '/merchant_id', 128),
    contract_id: id(value.contract_id, '/contract_id'),
    contract_version: Number(version),
    contract_hash: contractHash,
    quote_id: id(value.quote_id, '/quote_id'),
    total: total(value.total),
    issued_at: issuedAt,
    expires_at: expiresAt,
  });
}

export function createMandateRecord(options: CreateMandateRecordOptions): MandateRecord {
  const body = createMandateBody(options.body);
  return freezeRecord({
    body,
    body_digest: digest(options.bodyDigest, '/body_digest'),
    merchant_authorization: nonEmpty(options.merchantAuthorization, '/merchant_authorization'),
    status: 'active',
    created_at: body.issued_at,
    updated_at: body.issued_at,
  });
}

export function assertValidMandateRecord(candidate: unknown): MandateRecord {
  const value = record(candidate, '');
  exactKeys(value, RECORD_KEYS, '', ['consumed_at', 'expired_at', 'revoked_at']);
  const body = createMandateBody(value.body as MandateBody);
  const status = value.status;
  if (typeof status !== 'string' || !MANDATE_STATUSES.includes(status as MandateStatus)) {
    fail('/status', 'status is invalid');
  }
  const recordValue: MandateRecord = {
    body,
    body_digest: digest(value.body_digest, '/body_digest'),
    merchant_authorization: nonEmpty(value.merchant_authorization, '/merchant_authorization'),
    status: status as MandateStatus,
    created_at: iso(value.created_at, '/created_at'),
    updated_at: iso(value.updated_at, '/updated_at'),
    ...(value.consumed_at === undefined ? {} : { consumed_at: iso(value.consumed_at, '/consumed_at') }),
    ...(value.expired_at === undefined ? {} : { expired_at: iso(value.expired_at, '/expired_at') }),
    ...(value.revoked_at === undefined ? {} : { revoked_at: iso(value.revoked_at, '/revoked_at') }),
  };
  if (recordValue.created_at !== body.issued_at) fail('/created_at', 'created_at must equal issued_at');
  if (Date.parse(recordValue.updated_at) < Date.parse(recordValue.created_at)) {
    fail('/updated_at', 'updated_at cannot be before created_at');
  }
  const terminal = [
    recordValue.consumed_at,
    recordValue.expired_at,
    recordValue.revoked_at,
  ].filter((value) => value !== undefined);
  if (recordValue.status === 'active' && terminal.length !== 0) {
    fail('/status', 'active Mandates cannot have terminal timestamps');
  }
  if (recordValue.status !== 'active') {
    const expected = recordValue.status === 'consumed'
      ? recordValue.consumed_at
      : recordValue.status === 'expired'
        ? recordValue.expired_at
        : recordValue.revoked_at;
    if (expected === undefined || terminal.length !== 1 || recordValue.updated_at !== expected) {
      fail('/status', 'terminal Mandate status and timestamp mismatch');
    }
  }
  return freezeRecord(recordValue);
}

function transition(recordValue: MandateRecord, status: Exclude<MandateStatus, 'active'>, at: string): MandateRecord {
  const source = assertValidMandateRecord(recordValue);
  if (source.status !== 'active') fail('/status', `Mandate is terminal in ${source.status}`);
  const timestamp = iso(at, `/${status}_at`);
  if (Date.parse(timestamp) < Date.parse(source.created_at)) {
    fail(`/${status}_at`, 'terminal timestamp cannot be before created_at');
  }
  return assertValidMandateRecord({
    ...source,
    status,
    updated_at: timestamp,
    ...(status === 'consumed' ? { consumed_at: timestamp } : {}),
    ...(status === 'expired' ? { expired_at: timestamp } : {}),
    ...(status === 'revoked' ? { revoked_at: timestamp } : {}),
  });
}

export function consumeMandate(recordValue: MandateRecord, consumedAt: string): MandateRecord {
  return transition(recordValue, 'consumed', consumedAt);
}

export function expireMandate(recordValue: MandateRecord, expiredAt: string): MandateRecord {
  return transition(recordValue, 'expired', expiredAt);
}

export function revokeMandate(recordValue: MandateRecord, revokedAt: string): MandateRecord {
  return transition(recordValue, 'revoked', revokedAt);
}

export async function digestMandateBody(body: MandateBody, hasher: Hasher): Promise<string> {
  const encoded = new TextEncoder().encode(canonicalize(createMandateBody(body)));
  return `sha256:${await hasher.sha256Hex(encoded)}`;
}
