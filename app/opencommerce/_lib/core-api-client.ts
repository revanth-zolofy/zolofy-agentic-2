import type {
  CommerceEvent,
  CreateDraftQuoteResult,
  Quote,
  RawInputs,
} from '../../../packages/opencommerce-core/src/index';
import type { CommerceContract } from './types';
import type { CoreProjectionReviewRecord } from './core-review-store';

export type CoreApiRequestOptions = {
  readonly fetch?: typeof fetch;
  readonly idempotencyKey: string;
};

export type CoreContractSummary = {
  readonly merchant_id: string;
  readonly contract_id: string;
  readonly version: number;
  readonly status: 'published';
  readonly contract_hash: string;
};

export class CoreApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'CoreApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function endpoint(merchantId: string, suffix: string): string {
  if (merchantId.length === 0) throw new CoreApiError('INVALID_MERCHANT', 'merchantId is required', 400);
  return `/api/opencommerce/core/merchants/${encodeURIComponent(merchantId)}${suffix}`;
}

async function responseJson<T>(response: Response): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new CoreApiError('INVALID_RESPONSE', 'OpenCommerce server returned invalid JSON', response.status);
  }
  if (!response.ok) {
    const error = typeof body === 'object' && body !== null && 'error' in body
      ? (body as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error
      : undefined;
    throw new CoreApiError(
      typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED',
      typeof error?.message === 'string' ? error.message : 'OpenCommerce request failed',
      response.status,
      error?.details,
    );
  }
  return body as T;
}

function mutationHeaders(idempotencyKey: string, authorization?: string): HeadersInit {
  if (idempotencyKey.length === 0) {
    throw new CoreApiError('INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key is required', 400);
  }
  return {
    'content-type': 'application/json',
    'idempotency-key': idempotencyKey,
    ...(authorization === undefined ? {} : { authorization: `Bearer ${authorization}` }),
  };
}

export async function publishCoreContract(
  merchantId: string,
  legacyContract: CommerceContract,
  flowKey: string,
  review: CoreProjectionReviewRecord,
  adminPassword: string,
  options: CoreApiRequestOptions,
): Promise<{ readonly contract: CoreContractSummary }> {
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, '/contracts/publish'), {
    method: 'POST',
    headers: mutationHeaders(options.idempotencyKey, adminPassword),
    body: JSON.stringify({ legacyContract, flowKey, review }),
  }));
}

export async function createCoreQuote(
  merchantId: string,
  inputs: RawInputs,
  options: CoreApiRequestOptions,
): Promise<CreateDraftQuoteResult> {
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, '/quotes'), {
    method: 'POST',
    headers: mutationHeaders(options.idempotencyKey),
    body: JSON.stringify({ inputs }),
  }));
}

export const createCoreDraftQuote = createCoreQuote;

export async function getCoreQuote(
  merchantId: string,
  quoteId: string,
  fetcher: typeof fetch = fetch,
): Promise<Quote> {
  return responseJson(await fetcher(endpoint(merchantId, `/quotes/${encodeURIComponent(quoteId)}`)));
}

export async function getCoreQuoteEvents(
  merchantId: string,
  quoteId: string,
  fetcher: typeof fetch = fetch,
): Promise<readonly CommerceEvent[]> {
  return responseJson(await fetcher(endpoint(merchantId, `/quotes/${encodeURIComponent(quoteId)}/events`)));
}
