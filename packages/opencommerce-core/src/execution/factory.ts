/**
 * Execution attempt construction and lifecycle transitions. Pure: every
 * varying input (ids, clock) is injected.
 *
 * Transition rules:
 *   pending  -> succeeded | failed | in_doubt   (result of the single dispatch)
 *   in_doubt -> succeeded | failed | in_doubt   (result of a reconciliation)
 *   succeeded / failed                          terminal, immutable
 *
 * A transition out of `in_doubt` can only originate from reconciliation, so
 * `reconcile_count` is derived from the source state rather than a caller flag.
 */

import { structuralScan } from '../contract/validate.ts';
import { ContractValidationError, issue } from '../errors.ts';
import { isContractHash } from '../hash/index.ts';
import { isMoney, type Money } from '../money/index.ts';
import {
  EXECUTION_STATES,
  isTerminalExecutionState,
  type ExecutionAttempt,
  type ExecutionState,
} from './types.ts';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const FAILURE_CODE = /^[a-z][a-z0-9_]{0,63}$/;

export const MAX_FAILURE_REASON_CHARS = 1024;

const ATTEMPT_KEYS = Object.freeze([
  'execution_attempt_id',
  'merchant_id',
  'session_id',
  'quote_id',
  'mandate_id',
  'contract_id',
  'contract_version',
  'contract_hash',
  'adapter_id',
  'total',
  'state',
  'provider_reference',
  'failure_code',
  'failure_reason',
  'reconcile_count',
  'created_at',
  'updated_at',
  'succeeded_at',
  'failed_at',
  'in_doubt_at',
]);

const OPTIONAL_KEYS = Object.freeze([
  'provider_reference',
  'failure_code',
  'failure_reason',
  'succeeded_at',
  'failed_at',
  'in_doubt_at',
]);

export type ReserveExecutionOptions = {
  readonly executionAttemptId: string;
  readonly merchantId: string;
  readonly sessionId: string;
  readonly quoteId: string;
  readonly mandateId: string;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly contractHash: string;
  readonly adapterId: string;
  readonly total: Money;
  /** Milliseconds since the Unix epoch. */
  readonly now: number;
};

export type SucceedExecutionOptions = {
  readonly providerReference: string;
  readonly now: number;
};

export type FailExecutionOptions = {
  readonly failureCode: string;
  readonly failureReason: string;
  readonly now: number;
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

function exactKeys(value: Record<string, unknown>, path: string): void {
  const expected = new Set(ATTEMPT_KEYS);
  const optional = new Set(OPTIONAL_KEYS);
  const hasUnknown = Object.keys(value).some((key) => !expected.has(key));
  const hasMissing = ATTEMPT_KEYS.some((key) => !optional.has(key) && !Object.hasOwn(value, key));
  if (hasUnknown || hasMissing) {
    fail(path, `${path || 'ExecutionAttempt'} has missing or unknown fields`);
  }
}

function id(value: unknown, path: string, maxLength = 256): string {
  if (typeof value !== 'string' || value.length > maxLength || !SAFE_ID.test(value)) {
    fail(path, `${path} must be a safe identifier`);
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

function clock(now: number, path: string): string {
  if (!Number.isSafeInteger(now) || now < 0) {
    fail(path, 'now must be a non-negative integer of milliseconds');
  }
  return new Date(now).toISOString();
}

function total(value: unknown): Money {
  const money = record(value, '/total');
  const keys = Object.keys(money);
  if (keys.length !== 2 || !keys.includes('amount_minor') || !keys.includes('currency')) {
    fail('/total', 'total has missing or unknown fields');
  }
  if (!isMoney(money)) fail('/total', 'total must be valid money');
  return Object.freeze({
    amount_minor: money.amount_minor as number,
    currency: money.currency as Money['currency'],
  });
}

function failureCode(value: unknown, path: string): string {
  if (typeof value !== 'string' || !FAILURE_CODE.test(value)) {
    fail(path, `${path} must be a lowercase snake_case code of at most 64 characters`);
  }
  return value;
}

function failureReason(value: unknown, path: string): string {
  const candidate = nonEmpty(value, path);
  if (candidate.length > MAX_FAILURE_REASON_CHARS) {
    fail(path, `${path} must be at most ${MAX_FAILURE_REASON_CHARS} characters`);
  }
  return candidate;
}

function freeze(attempt: ExecutionAttempt): ExecutionAttempt {
  return Object.freeze({ ...attempt, total: Object.freeze({ ...attempt.total }) });
}

export function reserveExecutionAttempt(options: ReserveExecutionOptions): ExecutionAttempt {
  const timestamp = clock(options.now, '/created_at');
  return assertValidExecutionAttempt({
    execution_attempt_id: options.executionAttemptId,
    merchant_id: options.merchantId,
    session_id: options.sessionId,
    quote_id: options.quoteId,
    mandate_id: options.mandateId,
    contract_id: options.contractId,
    contract_version: options.contractVersion,
    contract_hash: options.contractHash,
    adapter_id: options.adapterId,
    total: options.total,
    state: 'pending',
    reconcile_count: 0,
    created_at: timestamp,
    updated_at: timestamp,
  });
}

function transition(
  attempt: ExecutionAttempt,
  next: ExecutionState,
  at: string,
  extra: Readonly<Record<string, unknown>>,
): ExecutionAttempt {
  const source = assertValidExecutionAttempt(attempt);
  if (isTerminalExecutionState(source.state)) {
    fail('/state', `ExecutionAttempt is terminal in ${source.state}`);
  }
  if (Date.parse(at) < Date.parse(source.updated_at)) {
    fail('/updated_at', 'ExecutionAttempt cannot move updated_at backwards');
  }
  // Only reconciliation can act on an in_doubt attempt; dispatch runs once.
  const reconciled = source.state === 'in_doubt';
  return assertValidExecutionAttempt({
    ...source,
    ...extra,
    state: next,
    reconcile_count: source.reconcile_count + (reconciled ? 1 : 0),
    updated_at: at,
  });
}

export function succeedExecutionAttempt(
  attempt: ExecutionAttempt,
  options: SucceedExecutionOptions,
): ExecutionAttempt {
  const at = clock(options.now, '/succeeded_at');
  return transition(attempt, 'succeeded', at, {
    provider_reference: options.providerReference,
    succeeded_at: at,
    // A resolved attempt keeps no residual failure detail.
    failure_code: undefined,
    failure_reason: undefined,
  });
}

export function failExecutionAttempt(
  attempt: ExecutionAttempt,
  options: FailExecutionOptions,
): ExecutionAttempt {
  const at = clock(options.now, '/failed_at');
  return transition(attempt, 'failed', at, {
    failure_code: options.failureCode,
    failure_reason: options.failureReason,
    failed_at: at,
  });
}

/**
 * Record an ambiguous outcome. Never call this for a definite provider failure —
 * an unknown outcome must not be retried as if nothing happened.
 */
export function doubtExecutionAttempt(
  attempt: ExecutionAttempt,
  options: FailExecutionOptions,
): ExecutionAttempt {
  const at = clock(options.now, '/in_doubt_at');
  const source = assertValidExecutionAttempt(attempt);
  return transition(attempt, 'in_doubt', at, {
    failure_code: options.failureCode,
    failure_reason: options.failureReason,
    // First entry into in_doubt stamps the moment; later reconciliations retain it.
    in_doubt_at: source.in_doubt_at ?? at,
  });
}

export function assertValidExecutionAttempt(candidate: unknown): ExecutionAttempt {
  const value = record(candidate, '');
  // Explicit `undefined` is how transitions clear optional fields; drop before shape checks.
  const present = Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  );
  exactKeys(present, '');

  const state = present.state;
  if (typeof state !== 'string' || !EXECUTION_STATES.includes(state as ExecutionState)) {
    fail('/state', 'ExecutionAttempt state is invalid');
  }
  const version = present.contract_version;
  if (!Number.isSafeInteger(version) || Number(version) < 1) {
    fail('/contract_version', 'contract_version must be a positive integer');
  }
  const contractHash = nonEmpty(present.contract_hash, '/contract_hash');
  if (!isContractHash(contractHash)) {
    throw new ContractValidationError([
      issue('INVALID_HASH_FORMAT', '/contract_hash', 'contract_hash must be sha256:<64 lowercase hex>'),
    ]);
  }
  const reconcileCount = present.reconcile_count;
  if (!Number.isSafeInteger(reconcileCount) || Number(reconcileCount) < 0) {
    fail('/reconcile_count', 'reconcile_count must be a non-negative integer');
  }

  const attempt: ExecutionAttempt = {
    execution_attempt_id: id(present.execution_attempt_id, '/execution_attempt_id'),
    merchant_id: id(present.merchant_id, '/merchant_id', 128),
    session_id: id(present.session_id, '/session_id'),
    quote_id: id(present.quote_id, '/quote_id'),
    mandate_id: id(present.mandate_id, '/mandate_id'),
    contract_id: id(present.contract_id, '/contract_id'),
    contract_version: Number(version),
    contract_hash: contractHash,
    adapter_id: id(present.adapter_id, '/adapter_id', 64),
    total: total(present.total),
    state: state as ExecutionState,
    ...(present.provider_reference === undefined
      ? {}
      : { provider_reference: id(present.provider_reference, '/provider_reference') }),
    ...(present.failure_code === undefined
      ? {}
      : { failure_code: failureCode(present.failure_code, '/failure_code') }),
    ...(present.failure_reason === undefined
      ? {}
      : { failure_reason: failureReason(present.failure_reason, '/failure_reason') }),
    reconcile_count: Number(reconcileCount),
    created_at: iso(present.created_at, '/created_at'),
    updated_at: iso(present.updated_at, '/updated_at'),
    ...(present.succeeded_at === undefined
      ? {}
      : { succeeded_at: iso(present.succeeded_at, '/succeeded_at') }),
    ...(present.failed_at === undefined ? {} : { failed_at: iso(present.failed_at, '/failed_at') }),
    ...(present.in_doubt_at === undefined
      ? {}
      : { in_doubt_at: iso(present.in_doubt_at, '/in_doubt_at') }),
  };

  if (Date.parse(attempt.updated_at) < Date.parse(attempt.created_at)) {
    fail('/updated_at', 'updated_at cannot be earlier than created_at');
  }
  for (const [field, at] of [
    ['succeeded_at', attempt.succeeded_at],
    ['failed_at', attempt.failed_at],
    ['in_doubt_at', attempt.in_doubt_at],
  ] as const) {
    if (at !== undefined && Date.parse(at) < Date.parse(attempt.created_at)) {
      fail(`/${field}`, `${field} cannot be earlier than created_at`);
    }
  }
  if (attempt.succeeded_at !== undefined && attempt.failed_at !== undefined) {
    fail('/state', 'ExecutionAttempt cannot both succeed and fail');
  }

  switch (attempt.state) {
    case 'pending':
      if (
        attempt.provider_reference !== undefined ||
        attempt.failure_code !== undefined ||
        attempt.failure_reason !== undefined ||
        attempt.succeeded_at !== undefined ||
        attempt.failed_at !== undefined ||
        attempt.in_doubt_at !== undefined ||
        attempt.reconcile_count !== 0
      ) {
        fail('/state', 'pending ExecutionAttempt cannot carry outcome detail');
      }
      break;
    case 'succeeded':
      if (
        attempt.provider_reference === undefined ||
        attempt.succeeded_at === undefined ||
        attempt.updated_at !== attempt.succeeded_at ||
        attempt.failure_code !== undefined ||
        attempt.failure_reason !== undefined
      ) {
        fail('/state', 'succeeded ExecutionAttempt requires a provider reference and matching timestamp');
      }
      break;
    case 'failed':
      if (
        attempt.failure_code === undefined ||
        attempt.failure_reason === undefined ||
        attempt.failed_at === undefined ||
        attempt.updated_at !== attempt.failed_at ||
        attempt.provider_reference !== undefined
      ) {
        fail('/state', 'failed ExecutionAttempt requires failure detail and matching timestamp');
      }
      break;
    case 'in_doubt':
      if (
        attempt.failure_code === undefined ||
        attempt.failure_reason === undefined ||
        attempt.in_doubt_at === undefined ||
        attempt.provider_reference !== undefined ||
        attempt.succeeded_at !== undefined ||
        attempt.failed_at !== undefined ||
        Date.parse(attempt.updated_at) < Date.parse(attempt.in_doubt_at)
      ) {
        fail('/state', 'in_doubt ExecutionAttempt requires ambiguity detail');
      }
      break;
  }

  return freeze(attempt);
}
