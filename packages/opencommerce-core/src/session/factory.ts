import { canonicalize } from '../canonical/index.ts';
import { structuralScan } from '../contract/validate.ts';
import { ContractValidationError, issue } from '../errors.ts';
import { isContractHash } from '../hash/index.ts';
import type { RawInputs } from '../resolver/types.ts';
import { COMMERCE_SESSION_STATES, type CommerceSession, type CommerceSessionState } from './types.ts';

export const MAX_SESSION_INTENT_CHARS = 4096;

export type CreateSessionOptions = {
  readonly sessionId: string;
  readonly merchantId: string;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly contractHash: string;
  readonly intentSnapshot: string;
  readonly inputSnapshot: RawInputs;
  readonly now: number;
};

export type CompleteSessionOptions =
  | { readonly state: 'open'; readonly quoteId: string; readonly now: number }
  | { readonly state: 'needs_input' | 'unresolvable'; readonly now: number };

function fail(path: string, message: string): never {
  throw new ContractValidationError([issue('UNEXPECTED_TYPE', path, message)]);
}

function nonEmpty(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, `${path} must be a non-empty string`);
  return value;
}

function boundedId(value: unknown, path: string, maxLength: number): string {
  const candidate = nonEmpty(value, path);
  if (candidate.length > maxLength) fail(path, `${path} must be at most ${maxLength} characters`);
  return candidate;
}

function intentSnapshot(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('/intent_snapshot', 'intent_snapshot must be a non-empty string');
  }
  if (value.length > MAX_SESSION_INTENT_CHARS) {
    fail('/intent_snapshot', `intent_snapshot must be at most ${MAX_SESSION_INTENT_CHARS} characters`);
  }
  const issues = structuralScan({ intent_snapshot: value });
  if (issues.length > 0) throw new ContractValidationError(issues);
  return value;
}

function clock(now: number): string {
  if (!Number.isSafeInteger(now) || now < 0) {
    fail('/updated_at', 'now must be a non-negative integer of milliseconds');
  }
  return new Date(now).toISOString();
}

function isoInstant(value: unknown, path: string): string {
  const candidate = nonEmpty(value, path);
  const parsed = Date.parse(candidate);
  if (!Number.isSafeInteger(parsed) || new Date(parsed).toISOString() !== candidate) {
    fail(path, `${path} must be a canonical ISO instant`);
  }
  return candidate;
}

function exactInputSnapshot(value: RawInputs): RawInputs {
  const issues = structuralScan(value);
  if (issues.length > 0) throw new ContractValidationError(issues);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('/input_snapshot', 'input_snapshot must be an object');
  }
  return JSON.parse(canonicalize(value)) as RawInputs;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

function frozenSession(session: CommerceSession): CommerceSession {
  return Object.freeze({
    ...session,
    input_snapshot: deepFreeze(session.input_snapshot),
  });
}

export function createSession(options: CreateSessionOptions): CommerceSession {
  boundedId(options.sessionId, '/session_id', 256);
  boundedId(options.merchantId, '/merchant_id', 128);
  boundedId(options.contractId, '/contract_id', 256);
  if (!Number.isSafeInteger(options.contractVersion) || options.contractVersion < 1) {
    fail('/contract_version', 'contract_version must be a positive integer');
  }
  if (!isContractHash(options.contractHash)) {
    throw new ContractValidationError([
      issue('INVALID_HASH_FORMAT', '/contract_hash', 'contract_hash must be sha256:<64 lowercase hex>'),
    ]);
  }
  const intent = intentSnapshot(options.intentSnapshot);
  const timestamp = clock(options.now);
  return frozenSession({
    session_id: options.sessionId,
    merchant_id: options.merchantId,
    contract_id: options.contractId,
    contract_version: options.contractVersion,
    contract_hash: options.contractHash,
    intent_snapshot: intent,
    input_snapshot: exactInputSnapshot(options.inputSnapshot),
    state: 'resolving',
    created_at: timestamp,
    updated_at: timestamp,
  });
}

export function completeSession(
  session: CommerceSession,
  options: CompleteSessionOptions,
): CommerceSession {
  const source = assertValidSession(session);
  if (source.state !== 'resolving') {
    fail('/state', `Only resolving Sessions can be completed; received ${source.state}`);
  }
  if (options.state === 'open') {
    nonEmpty(options.quoteId, '/quote_id');
  }
  const updatedAt = clock(options.now);
  if (Date.parse(updatedAt) < Date.parse(source.updated_at)) {
    fail('/updated_at', 'Session completion cannot move updated_at backwards');
  }
  return frozenSession({
    ...source,
    ...(options.state === 'open' ? { quote_id: options.quoteId } : {}),
    state: options.state,
    updated_at: updatedAt,
  });
}

export function assertValidSession(candidate: unknown): CommerceSession {
  const issues = structuralScan(candidate);
  if (issues.length > 0) throw new ContractValidationError(issues);
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    fail('', 'Session must be an object');
  }
  const value = candidate as Record<string, unknown>;
  const state = value.state;
  if (typeof state !== 'string' || !COMMERCE_SESSION_STATES.includes(state as CommerceSessionState)) {
    fail('/state', 'Session state is invalid');
  }
  const session: CommerceSession = {
    session_id: boundedId(value.session_id, '/session_id', 256),
    merchant_id: boundedId(value.merchant_id, '/merchant_id', 128),
    contract_id: boundedId(value.contract_id, '/contract_id', 256),
    contract_version: value.contract_version as number,
    contract_hash: nonEmpty(value.contract_hash, '/contract_hash'),
    intent_snapshot: intentSnapshot(value.intent_snapshot),
    input_snapshot: exactInputSnapshot(value.input_snapshot as RawInputs),
    ...(value.quote_id === undefined ? {} : { quote_id: boundedId(value.quote_id, '/quote_id', 256) }),
    state: state as CommerceSessionState,
    created_at: isoInstant(value.created_at, '/created_at'),
    updated_at: isoInstant(value.updated_at, '/updated_at'),
  };
  if (!Number.isSafeInteger(session.contract_version) || session.contract_version < 1) {
    fail('/contract_version', 'contract_version must be a positive integer');
  }
  if (!isContractHash(session.contract_hash)) {
    throw new ContractValidationError([
      issue('INVALID_HASH_FORMAT', '/contract_hash', 'contract_hash must be sha256:<64 lowercase hex>'),
    ]);
  }
  if (Date.parse(session.updated_at) < Date.parse(session.created_at)) {
    fail('/updated_at', 'updated_at cannot be earlier than created_at');
  }
  if (session.state === 'open' && session.quote_id === undefined) {
    fail('/quote_id', 'open Sessions require quote_id');
  }
  if (session.state !== 'open' && session.quote_id !== undefined) {
    fail('/quote_id', `${session.state} Sessions cannot carry quote_id`);
  }
  return frozenSession(session);
}
