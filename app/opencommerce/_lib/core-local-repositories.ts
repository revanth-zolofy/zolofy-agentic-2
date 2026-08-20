import {
  IMMUTABLE_STATUSES,
  OpenCommerceService,
  evaluatePublication,
  loadContract,
  type AppendResult,
  type CommerceContractV0,
  type CommerceEvent,
  type ContractId,
  type ContractRepository,
  type ContractSummary,
  type CreateDraftQuoteResult,
  type EventRepository,
  type MerchantId,
  type Quote,
  type QuoteId,
  type QuoteRepository,
  type QuoteStatus,
  type QuoteSummary,
  type RawInputs,
  assertValidSession,
  type CommerceSession,
  type SessionRepository,
} from '../../../packages/opencommerce-core/src/index';
import {
  coreContractId,
  toCommerceContractV0,
  type CoreAdapterReview,
} from './core-adapter';
import type { CommerceContract } from './types';

export const CORE_STORAGE_PREFIX = 'oc:core:v0';
export const PR4_QUOTE_TTL_SECONDS = 900;

export interface StorageLike {
  readonly length: number;
  clear(): void;
  getItem(key: string): string | null;
  key(index: number): string | null;
  removeItem(key: string): void;
  setItem(key: string, value: string): void;
}

export type CoreLocalRepositoryErrorCode =
  | 'STORAGE_UNAVAILABLE'
  | 'STORAGE_READ_FAILED'
  | 'STORAGE_WRITE_FAILED'
  | 'STORAGE_CORRUPT'
  | 'MERCHANT_SCOPE_MISMATCH'
  | 'CONTRACT_INVALID'
  | 'CONTRACT_NOT_FOUND'
  | 'PUBLICATION_BLOCKED'
  | 'CONTRACT_VERSION_CONFLICT'
  | 'QUOTE_INVALID'
  | 'QUOTE_IMMUTABLE'
  | 'QUOTE_TRANSITION_INVALID'
  | 'SESSION_INVALID'
  | 'EVENT_INVALID'
  | 'EVENT_ID_CONFLICT'
  | 'CORE_CONTRACT_NOT_PUBLISHED';

export class CoreLocalRepositoryError extends Error {
  readonly code: CoreLocalRepositoryErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: CoreLocalRepositoryErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'CoreLocalRepositoryError';
    this.code = code;
    this.details = details;
  }
}

type ContractState = {
  readonly storage_version: 1;
  readonly contracts: Readonly<Record<string, CommerceContractV0>>;
  readonly published_contract_id?: string;
};

type QuoteState = {
  readonly storage_version: 1;
  readonly quotes: Readonly<Record<string, Quote>>;
};

type SessionState = {
  readonly storage_version: 1;
  readonly sessions: Readonly<Record<string, CommerceSession>>;
};

type StoredEvent = {
  readonly idempotency_key: string;
  readonly event: CommerceEvent;
};

type EventState = {
  readonly storage_version: 1;
  readonly events: readonly StoredEvent[];
};

export type CoreProjectionReviewRecord = CoreAdapterReview & {
  readonly merchant_id: string;
  readonly legacy_version: number;
  readonly flow_key: string;
};

type ReviewState = {
  readonly storage_version: 1;
  readonly reviews: Readonly<Record<string, CoreProjectionReviewRecord>>;
};

const EMPTY_CONTRACTS: ContractState = { storage_version: 1, contracts: {} };
const EMPTY_QUOTES: QuoteState = { storage_version: 1, quotes: {} };
const EMPTY_SESSIONS: SessionState = { storage_version: 1, sessions: {} };
const EMPTY_EVENTS: EventState = { storage_version: 1, events: [] };
const EMPTY_REVIEWS: ReviewState = { storage_version: 1, reviews: {} };

function scope(merchantId: string): string {
  return encodeURIComponent(merchantId);
}

export const coreStorageKeys = {
  contracts: (merchantId: string) => `${CORE_STORAGE_PREFIX}:${scope(merchantId)}:contracts`,
  quotes: (merchantId: string) => `${CORE_STORAGE_PREFIX}:${scope(merchantId)}:quotes`,
  sessions: (merchantId: string) => `${CORE_STORAGE_PREFIX}:${scope(merchantId)}:sessions`,
  events: (merchantId: string) => `${CORE_STORAGE_PREFIX}:${scope(merchantId)}:events`,
  reviews: (merchantId: string) => `${CORE_STORAGE_PREFIX}:${scope(merchantId)}:reviews`,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson<T>(storage: StorageLike, key: string, fallback: T): T {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    throw new CoreLocalRepositoryError('STORAGE_READ_FAILED', `Unable to read ${key}`, {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', `Stored JSON is invalid at ${key}`, {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
}

function writeJson(storage: StorageLike, key: string, value: unknown): void {
  const raw = JSON.stringify(value);
  try {
    storage.setItem(key, raw);
    const persisted = storage.getItem(key);
    if (persisted !== raw) {
      throw new Error('Storage read-back did not match the requested write');
    }
  } catch (error) {
    throw new CoreLocalRepositoryError('STORAGE_WRITE_FAILED', `Unable to persist ${key}`, {
      cause: error instanceof Error ? error.message : String(error),
    });
  }
}

function contractState(storage: StorageLike, merchantId: string): ContractState {
  const state = readJson(storage, coreStorageKeys.contracts(merchantId), EMPTY_CONTRACTS);
  if (
    !isRecord(state) ||
    state.storage_version !== 1 ||
    !isRecord(state.contracts) ||
    (state.published_contract_id !== undefined && typeof state.published_contract_id !== 'string')
  ) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Core contract storage has an invalid shape');
  }
  return state as ContractState;
}

function quoteState(storage: StorageLike, merchantId: string): QuoteState {
  const state = readJson(storage, coreStorageKeys.quotes(merchantId), EMPTY_QUOTES);
  if (!isRecord(state) || state.storage_version !== 1 || !isRecord(state.quotes)) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Core Quote storage has an invalid shape');
  }
  return state as QuoteState;
}

function sessionState(storage: StorageLike, merchantId: string): SessionState {
  const state = readJson(storage, coreStorageKeys.sessions(merchantId), EMPTY_SESSIONS);
  if (!isRecord(state) || state.storage_version !== 1 || !isRecord(state.sessions)) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Core Session storage has an invalid shape');
  }
  return state as SessionState;
}

function eventState(storage: StorageLike, merchantId: string): EventState {
  const state = readJson(storage, coreStorageKeys.events(merchantId), EMPTY_EVENTS);
  if (!isRecord(state) || state.storage_version !== 1 || !Array.isArray(state.events)) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Core event storage has an invalid shape');
  }
  return state as EventState;
}

function reviewState(storage: StorageLike, merchantId: string): ReviewState {
  const state = readJson(storage, coreStorageKeys.reviews(merchantId), EMPTY_REVIEWS);
  if (!isRecord(state) || state.storage_version !== 1 || !isRecord(state.reviews)) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Core review storage has an invalid shape');
  }
  return state as ReviewState;
}

async function verifiedContract(
  candidate: unknown,
  merchantId: string,
): Promise<CommerceContractV0> {
  const loaded = await loadContract(candidate);
  if (!loaded.ok) {
    throw new CoreLocalRepositoryError('CONTRACT_INVALID', 'Stored Core contract failed validation or hash verification', {
      issues: loaded.issues,
    });
  }
  if (loaded.value.merchant_id !== merchantId) {
    throw new CoreLocalRepositoryError('MERCHANT_SCOPE_MISMATCH', 'Stored Core contract crossed merchant scope', {
      expected: merchantId,
      actual: loaded.value.merchant_id,
    });
  }
  return loaded.value;
}

export class CoreLocalContractRepository implements ContractRepository {
  private readonly storage: StorageLike;

  constructor(storage: StorageLike) {
    this.storage = storage;
  }

  async getContract(
    merchantId: MerchantId,
    contractId: ContractId,
  ): Promise<CommerceContractV0 | null> {
    const candidate = contractState(this.storage, merchantId).contracts[contractId];
    return candidate === undefined ? null : verifiedContract(candidate, merchantId);
  }

  async listContracts(merchantId: MerchantId): Promise<readonly ContractSummary[]> {
    const values = Object.values(contractState(this.storage, merchantId).contracts);
    const verified = await Promise.all(values.map((contract) => verifiedContract(contract, merchantId)));
    return verified.map((contract) => ({
      contract_id: contract.contract_id,
      merchant_id: contract.merchant_id,
      version: contract.version,
      status: contract.status,
      contract_hash: contract.contract_hash,
      created_at: contract.created_at,
    }));
  }

  async getPublishedContract(merchantId: MerchantId): Promise<CommerceContractV0 | null> {
    const state = contractState(this.storage, merchantId);
    if (state.published_contract_id === undefined) return null;
    const candidate = state.contracts[state.published_contract_id];
    if (candidate === undefined) {
      throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Published Core contract pointer is dangling');
    }
    const contract = await verifiedContract(candidate, merchantId);
    if (contract.status !== 'published') {
      throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Published Core contract pointer targets a draft');
    }
    return contract;
  }

  async getExactContractVersion(
    merchantId: MerchantId,
    contractId: ContractId,
    version: number,
    contractHash: string,
  ): Promise<CommerceContractV0 | null> {
    const contract = await this.getContract(merchantId, contractId);
    return contract !== null &&
      contract.version === version &&
      contract.contract_hash === contractHash
      ? contract
      : null;
  }

  async putDraft(merchantId: MerchantId, contract: CommerceContractV0): Promise<void> {
    if (contract.merchant_id !== merchantId) {
      throw new CoreLocalRepositoryError('MERCHANT_SCOPE_MISMATCH', 'Cannot store another merchant’s contract');
    }
    const verified = await verifiedContract(contract, merchantId);
    if (verified.status !== 'draft') {
      throw new CoreLocalRepositoryError('CONTRACT_INVALID', 'putDraft accepts only draft contracts');
    }
    const state = contractState(this.storage, merchantId);
    const previous = state.contracts[verified.contract_id];
    if (previous !== undefined) {
      const stored = await verifiedContract(previous, merchantId);
      if (verified.version < stored.version) {
        throw new CoreLocalRepositoryError('CONTRACT_VERSION_CONFLICT', 'Cannot replace a newer Core contract version');
      }
      if (verified.version === stored.version && verified.contract_hash !== stored.contract_hash) {
        throw new CoreLocalRepositoryError(
          'CONTRACT_VERSION_CONFLICT',
          'Same-version Core contracts cannot have different commercial hashes',
        );
      }
    }
    writeJson(this.storage, coreStorageKeys.contracts(merchantId), {
      ...state,
      contracts: { ...state.contracts, [verified.contract_id]: verified },
      // A draft cannot continue serving buyers under the same stable id.
      ...(state.published_contract_id === verified.contract_id
        ? { published_contract_id: undefined }
        : {}),
    } satisfies ContractState);
  }

  async publish(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0> {
    const state = contractState(this.storage, merchantId);
    const candidate = state.contracts[contractId];
    if (candidate === undefined) {
      throw new CoreLocalRepositoryError('CONTRACT_NOT_FOUND', `Core contract "${contractId}" was not found`);
    }
    const contract = await verifiedContract(candidate, merchantId);
    const decision = evaluatePublication(contract);
    if (!decision.publishable) {
      throw new CoreLocalRepositoryError('PUBLICATION_BLOCKED', 'Core publication authority gate blocked the contract', {
        blockers: decision.blockers,
      });
    }
    const published = await verifiedContract({ ...contract, status: 'published' }, merchantId);
    const next: ContractState = {
      storage_version: 1,
      contracts: { ...state.contracts, [contractId]: published },
      published_contract_id: contractId,
    };
    writeJson(this.storage, coreStorageKeys.contracts(merchantId), next);
    return published;
  }
}

export class CoreLocalSessionRepository implements SessionRepository {
  constructor(private readonly storage: StorageLike) {}

  async getSession(merchantId: MerchantId, sessionId: string): Promise<CommerceSession | null> {
    const candidate = sessionState(this.storage, merchantId).sessions[sessionId];
    if (candidate === undefined) return null;
    const session = assertValidSession(candidate);
    if (session.merchant_id !== merchantId) {
      throw new CoreLocalRepositoryError('MERCHANT_SCOPE_MISMATCH', 'Stored Session crossed merchant scope');
    }
    return session;
  }

  async createSession(merchantId: MerchantId, session: CommerceSession): Promise<void> {
    const candidate = assertValidSession(session);
    if (candidate.merchant_id !== merchantId || candidate.state !== 'resolving') {
      throw new CoreLocalRepositoryError('SESSION_INVALID', 'Session must start resolving under the acting merchant');
    }
    const state = sessionState(this.storage, merchantId);
    if (state.sessions[candidate.session_id] !== undefined) {
      throw new CoreLocalRepositoryError('SESSION_INVALID', 'Session id is already stored');
    }
    writeJson(this.storage, coreStorageKeys.sessions(merchantId), {
      storage_version: 1,
      sessions: { ...state.sessions, [candidate.session_id]: candidate },
    } satisfies SessionState);
  }

  async completeSession(merchantId: MerchantId, session: CommerceSession): Promise<void> {
    const candidate = assertValidSession(session);
    const state = sessionState(this.storage, merchantId);
    const previous = state.sessions[candidate.session_id];
    if (previous === undefined || previous.state !== 'resolving' || candidate.state === 'resolving') {
      throw new CoreLocalRepositoryError('SESSION_INVALID', 'Invalid Session transition');
    }
    writeJson(this.storage, coreStorageKeys.sessions(merchantId), {
      storage_version: 1,
      sessions: { ...state.sessions, [candidate.session_id]: candidate },
    } satisfies SessionState);
  }
}

const QUOTE_STATUSES: readonly QuoteStatus[] = [
  'draft',
  'needs_merchant_review',
  'issued',
  'accepted',
  'rejected',
];

function assertQuote(candidate: unknown, merchantId: string): Quote {
  if (!isRecord(candidate)) {
    throw new CoreLocalRepositoryError('QUOTE_INVALID', 'Stored Quote is not an object');
  }
  if (candidate.merchant_id !== merchantId) {
    throw new CoreLocalRepositoryError('MERCHANT_SCOPE_MISMATCH', 'Stored Quote crossed merchant scope');
  }
  if (
    typeof candidate.quote_id !== 'string' ||
    typeof candidate.contract_id !== 'string' ||
    typeof candidate.contract_hash !== 'string' ||
    typeof candidate.status !== 'string' ||
    !QUOTE_STATUSES.includes(candidate.status as QuoteStatus) ||
    !Array.isArray(candidate.line_items) ||
    !isRecord(candidate.total) ||
    typeof candidate.created_at !== 'string' ||
    typeof candidate.expires_at !== 'string'
  ) {
    throw new CoreLocalRepositoryError('QUOTE_INVALID', 'Stored Quote has an invalid shape');
  }
  return candidate as unknown as Quote;
}

function sameQuoteIdentity(left: Quote, right: Quote): boolean {
  return (
    left.quote_id === right.quote_id &&
    left.merchant_id === right.merchant_id &&
    left.contract_id === right.contract_id &&
    left.contract_version === right.contract_version &&
    left.contract_hash === right.contract_hash &&
    left.created_at === right.created_at
  );
}

export class CoreLocalQuoteRepository implements QuoteRepository {
  private readonly storage: StorageLike;

  constructor(storage: StorageLike) {
    this.storage = storage;
  }

  async getQuote(merchantId: MerchantId, quoteId: QuoteId): Promise<Quote | null> {
    const candidate = quoteState(this.storage, merchantId).quotes[quoteId];
    return candidate === undefined ? null : assertQuote(candidate, merchantId);
  }

  async listQuotes(merchantId: MerchantId): Promise<readonly QuoteSummary[]> {
    return Object.values(quoteState(this.storage, merchantId).quotes).map((candidate) => {
      const quote = assertQuote(candidate, merchantId);
      return {
        quote_id: quote.quote_id,
        merchant_id: quote.merchant_id,
        contract_hash: quote.contract_hash,
        status: quote.status,
        created_at: quote.created_at,
        expires_at: quote.expires_at,
      };
    });
  }

  async putQuote(merchantId: MerchantId, quote: Quote): Promise<void> {
    const candidate = assertQuote(quote, merchantId);
    const state = quoteState(this.storage, merchantId);
    const previousRaw = state.quotes[candidate.quote_id];
    if (previousRaw !== undefined) {
      const previous = assertQuote(previousRaw, merchantId);
      if (!sameQuoteIdentity(previous, candidate)) {
        throw new CoreLocalRepositoryError('QUOTE_INVALID', 'Quote identity and contract binding are immutable');
      }
      if (IMMUTABLE_STATUSES.includes(previous.status)) {
        throw new CoreLocalRepositoryError('QUOTE_IMMUTABLE', `Quote is immutable in ${previous.status} status`);
      }
      const allowed: Readonly<Record<QuoteStatus, readonly QuoteStatus[]>> = {
        draft: ['draft', 'needs_merchant_review', 'issued', 'rejected'],
        needs_merchant_review: ['needs_merchant_review', 'issued', 'rejected'],
        issued: [],
        accepted: [],
        rejected: [],
      };
      if (!allowed[previous.status].includes(candidate.status)) {
        throw new CoreLocalRepositoryError(
          'QUOTE_TRANSITION_INVALID',
          `Quote transition ${previous.status} -> ${candidate.status} is not allowed`,
        );
      }
    }
    writeJson(this.storage, coreStorageKeys.quotes(merchantId), {
      storage_version: 1,
      quotes: { ...state.quotes, [candidate.quote_id]: candidate },
    } satisfies QuoteState);
  }
}

function assertEvent(candidate: unknown, merchantId: string): CommerceEvent {
  if (
    !isRecord(candidate) ||
    typeof candidate.event_id !== 'string' ||
    candidate.merchant_id !== merchantId ||
    typeof candidate.type !== 'string' ||
    typeof candidate.occurred_at !== 'string' ||
    typeof candidate.idempotency_key !== 'string' ||
    !isRecord(candidate.payload)
  ) {
    throw new CoreLocalRepositoryError('EVENT_INVALID', 'Commerce event has an invalid shape or merchant scope');
  }
  return candidate as unknown as CommerceEvent;
}

export class CoreLocalEventRepository implements EventRepository {
  private readonly storage: StorageLike;

  constructor(storage: StorageLike) {
    this.storage = storage;
  }

  async appendEvent(
    merchantId: MerchantId,
    event: CommerceEvent,
    idempotencyKey: string,
  ): Promise<AppendResult> {
    const candidate = assertEvent(event, merchantId);
    if (candidate.idempotency_key !== idempotencyKey) {
      throw new CoreLocalRepositoryError('EVENT_INVALID', 'Event and append idempotency keys disagree');
    }
    const state = eventState(this.storage, merchantId);
    const replay = state.events.find((entry) => entry.idempotency_key === idempotencyKey);
    if (replay !== undefined) {
      return { appended: false, event: assertEvent(replay.event, merchantId) };
    }
    const duplicateId = state.events.find((entry) => entry.event.event_id === candidate.event_id);
    if (duplicateId !== undefined) {
      throw new CoreLocalRepositoryError('EVENT_ID_CONFLICT', 'Event id is already bound to another append');
    }
    writeJson(this.storage, coreStorageKeys.events(merchantId), {
      storage_version: 1,
      events: [...state.events, { idempotency_key: idempotencyKey, event: candidate }],
    } satisfies EventState);
    return { appended: true, event: candidate };
  }

  async listEvents(merchantId: MerchantId, quoteId?: QuoteId): Promise<readonly CommerceEvent[]> {
    return eventState(this.storage, merchantId).events
      .map((entry) => assertEvent(entry.event, merchantId))
      .filter((event) => quoteId === undefined || event.quote_id === quoteId);
  }

  async listSessionEvents(merchantId: MerchantId, sessionId: string): Promise<readonly CommerceEvent[]> {
    return eventState(this.storage, merchantId).events
      .map((entry) => assertEvent(entry.event, merchantId))
      .filter((event) => event.session_id === sessionId);
  }
}

function reviewKey(version: number, flowKey: string): string {
  return `${version}:${flowKey}`;
}

export function getCoreProjectionReview(
  storage: StorageLike,
  merchantId: string,
  legacyVersion: number,
  flowKey: string,
): CoreProjectionReviewRecord | null {
  const record = reviewState(storage, merchantId).reviews[reviewKey(legacyVersion, flowKey)];
  if (record === undefined) return null;
  if (
    record.merchant_id !== merchantId ||
    record.legacy_version !== legacyVersion ||
    record.flow_key !== flowKey ||
    record.currency !== 'confirmed' ||
    record.generated_projection !== 'confirmed' ||
    typeof record.reviewed_at !== 'string'
  ) {
    throw new CoreLocalRepositoryError('STORAGE_CORRUPT', 'Core projection review evidence is invalid');
  }
  return record;
}

export function confirmCoreProjectionReview(
  storage: StorageLike,
  merchantId: string,
  legacyVersion: number,
  flowKey: string,
  reviewedAt: string,
): CoreProjectionReviewRecord {
  const state = reviewState(storage, merchantId);
  const record: CoreProjectionReviewRecord = {
    merchant_id: merchantId,
    legacy_version: legacyVersion,
    flow_key: flowKey,
    currency: 'confirmed',
    generated_projection: 'confirmed',
    reviewed_at: reviewedAt,
  };
  writeJson(storage, coreStorageKeys.reviews(merchantId), {
    storage_version: 1,
    reviews: { ...state.reviews, [reviewKey(legacyVersion, flowKey)]: record },
  } satisfies ReviewState);
  return record;
}

export function browserStorage(): StorageLike {
  if (typeof window === 'undefined' || window.localStorage === undefined) {
    throw new CoreLocalRepositoryError('STORAGE_UNAVAILABLE', 'Core browser storage is unavailable');
  }
  return window.localStorage;
}

export function browserCoreRepositories(storage: StorageLike = browserStorage()) {
  return {
    contracts: new CoreLocalContractRepository(storage),
    quotes: new CoreLocalQuoteRepository(storage),
    sessions: new CoreLocalSessionRepository(storage),
    events: new CoreLocalEventRepository(storage),
  };
}

export async function publishLegacyContractToCore(
  legacyContract: CommerceContract,
  flowKey: string,
  review: CoreProjectionReviewRecord,
  storage: StorageLike = browserStorage(),
): Promise<CommerceContractV0> {
  if (
    review.merchant_id !== legacyContract.merchantSlug ||
    review.legacy_version !== legacyContract.version ||
    review.flow_key !== flowKey
  ) {
    throw new CoreLocalRepositoryError('PUBLICATION_BLOCKED', 'Core review evidence does not match this draft and flow');
  }
  const draft = await toCommerceContractV0(legacyContract, {
    flowKey,
    quoteTtlSeconds: PR4_QUOTE_TTL_SECONDS,
    review,
  });
  const decision = evaluatePublication(draft);
  if (!decision.publishable) {
    throw new CoreLocalRepositoryError('PUBLICATION_BLOCKED', 'Core publication authority gate blocked the contract', {
      blockers: decision.blockers,
    });
  }
  const contracts = new CoreLocalContractRepository(storage);
  await contracts.putDraft(draft.merchant_id, draft);
  return contracts.publish(draft.merchant_id, draft.contract_id);
}

function randomId(prefix: string): string {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') {
    throw new CoreLocalRepositoryError('STORAGE_UNAVAILABLE', 'crypto.randomUUID() is unavailable');
  }
  return `${prefix}:${crypto.randomUUID()}`;
}

export async function createPublishedCoreDraftQuote(
  legacyContract: CommerceContract,
  flowKey: string,
  inputs: RawInputs,
  storage: StorageLike = browserStorage(),
  now = Date.now(),
): Promise<CreateDraftQuoteResult> {
  const repositories = browserCoreRepositories(storage);
  const expectedId = coreContractId(legacyContract.merchantSlug, flowKey);
  const published = await repositories.contracts.getPublishedContract(legacyContract.merchantSlug);
  const current = await repositories.contracts.getContract(legacyContract.merchantSlug, expectedId);
  if (
    published === null ||
    current === null ||
    published.contract_id !== expectedId ||
    current.contract_hash !== published.contract_hash ||
    published.version !== legacyContract.version
  ) {
    throw new CoreLocalRepositoryError(
      'CORE_CONTRACT_NOT_PUBLISHED',
      'The selected flow does not have a current authoritative Core publication',
    );
  }
  const operationKey = randomId('operation');
  const service = new OpenCommerceService({
    ...repositories,
    eventId: (key, ordinal, type) => `event:${key}:${ordinal}:${type}`,
  });
  return service.createDraftQuote({
    merchantId: published.merchant_id,
    contractId: published.contract_id,
    inputs,
    quoteId: randomId('quote'),
    operationKey,
    now,
  });
}
