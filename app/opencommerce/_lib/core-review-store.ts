import type { CoreAdapterReview } from './core-adapter';

const REVIEW_STORAGE_PREFIX = 'oc:core:v0';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type CoreProjectionReviewRecord = CoreAdapterReview & {
  readonly merchant_id: string;
  readonly legacy_version: number;
  readonly flow_key: string;
};

type ReviewState = {
  readonly storage_version: 1;
  readonly reviews: Readonly<Record<string, CoreProjectionReviewRecord>>;
};

export class CoreReviewStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoreReviewStoreError';
  }
}

function storageKey(merchantId: string): string {
  return `${REVIEW_STORAGE_PREFIX}:${encodeURIComponent(merchantId)}:reviews`;
}

function reviewKey(version: number, flowKey: string): string {
  return `${version}:${flowKey}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readState(storage: StorageLike, merchantId: string): ReviewState {
  let raw: string | null;
  try {
    raw = storage.getItem(storageKey(merchantId));
  } catch {
    throw new CoreReviewStoreError('Unable to read Core projection review evidence');
  }
  if (raw === null) return { storage_version: 1, reviews: {} };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new CoreReviewStoreError('Core projection review evidence is corrupt');
  }
  if (!isRecord(value) || value.storage_version !== 1 || !isRecord(value.reviews)) {
    throw new CoreReviewStoreError('Core projection review evidence has an invalid shape');
  }
  return value as ReviewState;
}

function assertReview(
  value: unknown,
  merchantId: string,
  legacyVersion: number,
  flowKey: string,
): CoreProjectionReviewRecord {
  if (
    !isRecord(value) ||
    value.merchant_id !== merchantId ||
    value.legacy_version !== legacyVersion ||
    value.flow_key !== flowKey ||
    value.currency !== 'confirmed' ||
    value.generated_projection !== 'confirmed' ||
    typeof value.reviewed_at !== 'string' ||
    !Number.isFinite(Date.parse(value.reviewed_at))
  ) {
    throw new CoreReviewStoreError('Core projection review evidence is invalid');
  }
  return value as CoreProjectionReviewRecord;
}

export function browserStorage(): StorageLike {
  if (typeof window === 'undefined' || window.localStorage === undefined) {
    throw new CoreReviewStoreError('Core browser review storage is unavailable');
  }
  return window.localStorage;
}

export function getCoreProjectionReview(
  storage: StorageLike,
  merchantId: string,
  legacyVersion: number,
  flowKey: string,
): CoreProjectionReviewRecord | null {
  const record = readState(storage, merchantId).reviews[reviewKey(legacyVersion, flowKey)];
  return record === undefined ? null : assertReview(record, merchantId, legacyVersion, flowKey);
}

export function confirmCoreProjectionReview(
  storage: StorageLike,
  merchantId: string,
  legacyVersion: number,
  flowKey: string,
  reviewedAt: string,
): CoreProjectionReviewRecord {
  const state = readState(storage, merchantId);
  const record = assertReview({
    merchant_id: merchantId,
    legacy_version: legacyVersion,
    flow_key: flowKey,
    currency: 'confirmed',
    generated_projection: 'confirmed',
    reviewed_at: reviewedAt,
  }, merchantId, legacyVersion, flowKey);
  const serialized = JSON.stringify({
    storage_version: 1,
    reviews: { ...state.reviews, [reviewKey(legacyVersion, flowKey)]: record },
  } satisfies ReviewState);
  try {
    storage.setItem(storageKey(merchantId), serialized);
    if (storage.getItem(storageKey(merchantId)) !== serialized) {
      throw new Error('Review evidence read-back mismatch');
    }
  } catch {
    throw new CoreReviewStoreError('Unable to persist Core projection review evidence');
  }
  return record;
}
