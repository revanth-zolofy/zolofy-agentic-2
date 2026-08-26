import type {
  CommerceContractV0,
  CommerceEvent,
  CommerceSession,
  CreateDraftQuoteResult,
  ExecutionAttempt,
  MandateRecord,
  Quote,
  RawInputs,
  ResolutionResult,
} from '../../../packages/opencommerce-core/src/index';
import type { CommerceContract } from './types';
import type { CoreProjectionReviewRecord } from './core-review-store';
import type { MerchantLabDraftDocument } from './draft-schema';
import type { MerchantProfileDocument } from './merchant-profile';
import { inspectAssetBytes, type StoredAssetSummary } from './asset';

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

export type ApproveCoreQuoteResult = {
  readonly quote: Quote;
  readonly event: CommerceEvent;
  readonly replayed: boolean;
};

/**
 * Merchant approval of a Quote awaiting review.
 *
 * Administrator-gated, and deliberately narrow: it moves the Quote from
 * needs_merchant_review to issued and does nothing else. It issues no Mandate,
 * accepts nothing for a buyer, and touches no buyer authorization grant.
 */
export async function approveCoreQuote(
  merchantId: string,
  quoteId: string,
  adminPassword: string,
  options: CoreApiRequestOptions,
): Promise<ApproveCoreQuoteResult> {
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, `/quotes/${encodeURIComponent(quoteId)}/approve`), {
    method: 'POST',
    headers: mutationHeaders(options.idempotencyKey, adminPassword),
    body: JSON.stringify({}),
  }));
}

/**
 * The merchant's current published Core Contract, or null when none exists.
 *
 * Core is the authority for published merchant identity, so a control surface
 * with an empty browser can still resolve who the merchant is.
 */
export async function getPublishedCoreContract(
  merchantId: string,
  fetcher: typeof fetch = fetch,
): Promise<CommerceContractV0 | null> {
  const response = await fetcher(endpoint(merchantId, '/contracts/published'));
  if (response.status === 404) return null;
  return responseJson(response);
}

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

/* ── buyer surface ─────────────────────────────────────────────────────
 *
 * Read paths are public: a Session, its Quote and its trace carry no
 * secrets. The single write path, authorization, is gated by a one-time
 * buyer grant that travels only in an Authorization header.
 */

export type CoreSessionTrace = {
  readonly session: CommerceSession;
  readonly events: readonly CommerceEvent[];
};

export async function getCoreSessionTrace(
  merchantId: string,
  sessionId: string,
  fetcher: typeof fetch = fetch,
): Promise<CoreSessionTrace> {
  return responseJson(await fetcher(endpoint(merchantId, `/sessions/${encodeURIComponent(sessionId)}/trace`)));
}

export async function getCoreMandate(
  merchantId: string,
  sessionId: string,
  mandateId: string,
  fetcher: typeof fetch = fetch,
): Promise<MandateRecord> {
  return responseJson(await fetcher(endpoint(
    merchantId,
    `/sessions/${encodeURIComponent(sessionId)}/mandates/${encodeURIComponent(mandateId)}`,
  )));
}

/**
 * One execution attempt. Public read: an attempt carries no secret, and the
 * buyer is entitled to see whether their authorization was acted on.
 */
export async function getCoreExecution(
  merchantId: string,
  sessionId: string,
  mandateId: string,
  executionAttemptId: string,
  fetcher: typeof fetch = fetch,
): Promise<ExecutionAttempt> {
  return responseJson(await fetcher(endpoint(
    merchantId,
    `/sessions/${encodeURIComponent(sessionId)}/mandates/${encodeURIComponent(mandateId)}`
      + `/executions/${encodeURIComponent(executionAttemptId)}`,
  )));
}

export type AuthorizeCoreSessionResponse = {
  readonly session_id: string;
  readonly quote: Quote;
  readonly mandate: MandateRecord;
  readonly events: readonly CommerceEvent[];
  readonly authorized_at: string;
};

/**
 * Redeem a buyer authorization grant.
 *
 * The grant is passed as `Authorization: Grant <secret>` and never as a query
 * parameter or request-body field, so it cannot leak through a URL, a server
 * access log, or a referrer header.
 */
export async function authorizeCoreSession(
  merchantId: string,
  sessionId: string,
  quoteId: string,
  grant: string,
  options: CoreApiRequestOptions,
): Promise<AuthorizeCoreSessionResponse> {
  const fetcher = options.fetch ?? fetch;
  if (options.idempotencyKey.length === 0) {
    throw new CoreApiError('INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key is required', 400);
  }
  return responseJson(await fetcher(endpoint(merchantId, `/sessions/${encodeURIComponent(sessionId)}/authorize`), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': options.idempotencyKey,
      authorization: `Grant ${grant}`,
    },
    body: JSON.stringify({ quote_id: quoteId }),
  }));
}

/* ── Merchant Lab: persisted authoring drafts ───────────────────────────
 *
 * These wire types are declared locally rather than imported from
 * `_server/*` on purpose: this module is imported by client components, and
 * keeping it free of any (even type-only) reference to server modules means
 * there is no path by which a bundler misconfiguration could ever pull
 * server code — postgres, node:crypto — into a browser bundle.
 */

export type MerchantLabDraftWire = {
  readonly merchant_id: string;
  readonly draft_id: string;
  readonly contract_id: string;
  readonly base_version: number | null;
  readonly base_contract_hash: string | null;
  readonly document: MerchantLabDraftDocument;
  readonly revision: number;
  readonly status: 'open' | 'published' | 'abandoned';
  readonly published_version: number | null;
  readonly published_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
};

export type MerchantProfileWire = {
  readonly merchant_id: string;
  readonly document: MerchantProfileDocument;
  readonly revision: number;
  readonly created_at: string;
  readonly updated_at: string;
};

export type MerchantLabWorkspaceWire = {
  readonly published: CommerceContractV0 | null;
  readonly draft: MerchantLabDraftWire;
  readonly profile: MerchantProfileWire;
};

/**
 * Save the whole Business Profile.
 *
 * Deliberately its own endpoint on its own lifecycle: presentation is not
 * commerce, so this neither compiles nor publishes anything, and a merchant
 * changing a logo or turning Vibe Shopping on does not mint a Contract
 * version. Last write wins; there is no revision to reconcile.
 */
export async function saveMerchantProfile(
  merchantId: string,
  document: MerchantProfileDocument,
  adminPassword: string,
  options: CoreApiRequestOptions,
): Promise<MerchantProfileWire> {
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, '/profile'), {
    method: 'PUT',
    headers: mutationHeaders(options.idempotencyKey, adminPassword),
    body: JSON.stringify({ document }),
  }));
}

/**
 * The merchant's workspace: whatever is published, plus their one open
 * authoring draft — created server-side, bootstrapped from the published
 * contract, if this is the first time this merchant's draft is requested.
 */
export async function getMerchantLabWorkspace(
  merchantId: string,
  adminPassword: string,
  fetcher: typeof fetch = fetch,
): Promise<MerchantLabWorkspaceWire> {
  return responseJson(await fetcher(endpoint(merchantId, '/draft'), {
    headers: { authorization: `Bearer ${adminPassword}` },
  }));
}

export async function saveMerchantLabDraft(
  merchantId: string,
  draftId: string,
  expectedRevision: number,
  document: MerchantLabDraftDocument,
  adminPassword: string,
  options: CoreApiRequestOptions,
): Promise<MerchantLabDraftWire> {
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, '/draft'), {
    method: 'PUT',
    headers: mutationHeaders(options.idempotencyKey, adminPassword),
    body: JSON.stringify({ draft_id: draftId, expected_revision: expectedRevision, document }),
  }));
}

/**
 * Upload one image and get back the URL to store on the profile.
 *
 * Validated locally FIRST, before a byte leaves the browser. The server
 * re-runs the identical check (both call `inspectAssetBytes`), so this is
 * not the security boundary -- it is the difference between an instant,
 * specific "that is not an image" and a round trip that ends in the same
 * answer. The server's copy is the one that binds.
 *
 * The file is the request body. No multipart, no field names: one image,
 * one request.
 */
export async function uploadMerchantAsset(
  merchantId: string,
  file: File,
  adminPassword: string,
  options: { readonly fetch?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<StoredAssetSummary> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const inspected = inspectAssetBytes(bytes);
  if (!inspected.ok) {
    throw new CoreApiError(
      `ASSET_${inspected.rejection.code}`,
      inspected.rejection.message,
      inspected.rejection.code === 'TOO_LARGE' ? 413 : 415,
    );
  }
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, '/assets'), {
    method: 'POST',
    headers: {
      /* What the bytes actually are, per the local inspection -- not
       * `file.type`, which is the operating system's guess from an
       * extension and can simply be wrong. */
      'content-type': inspected.mime,
      authorization: `Bearer ${adminPassword}`,
    },
    body: bytes,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  }));
}

export type PublicMerchantBrand = {
  readonly merchant_id: string;
  readonly display_name: string;
  readonly location?: string;
  readonly logo_image?: string;
  readonly cover_image?: string;
  readonly accent_color?: string;
};

/**
 * A merchant's presentation for a buyer-facing surface. No authorization:
 * this endpoint returns presentation only, and the surfaces that call it
 * are held by buyers, not administrators.
 *
 * Returns null rather than throwing when there is no published merchant
 * behind the slug — a missing logo must never cost a buyer their offer.
 */
export async function getPublicMerchantBrand(
  merchantId: string,
  fetcher: typeof fetch = fetch,
): Promise<PublicMerchantBrand | null> {
  try {
    const response = await fetcher(endpoint(merchantId, '/brand'));
    if (!response.ok) return null;
    return await response.json() as PublicMerchantBrand;
  } catch {
    return null;
  }
}

export type TestResolveMerchantLabDraftResult = ResolutionResult;

/** Dry-run resolution against the draft. Creates nothing; no Idempotency-Key
 *  is required because there is no write to replay. */
export async function testResolveMerchantLabDraft(
  merchantId: string,
  draftId: string,
  inputs: RawInputs,
  adminPassword: string,
  fetcher: typeof fetch = fetch,
): Promise<TestResolveMerchantLabDraftResult> {
  return responseJson(await fetcher(endpoint(merchantId, '/draft/test-resolve'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminPassword}` },
    body: JSON.stringify({ draft_id: draftId, inputs }),
  }));
}

export type PublishMerchantLabDraftResult = {
  readonly merchant_id: string;
  readonly contract_id: string;
  readonly version: number;
  readonly status: 'published';
  readonly contract_hash: string;
  readonly draft_id: string;
};

export async function publishMerchantLabDraft(
  merchantId: string,
  draftId: string,
  expectedRevision: number,
  adminPassword: string,
  options: CoreApiRequestOptions,
): Promise<PublishMerchantLabDraftResult> {
  const fetcher = options.fetch ?? fetch;
  return responseJson(await fetcher(endpoint(merchantId, '/draft/publish'), {
    method: 'POST',
    headers: mutationHeaders(options.idempotencyKey, adminPassword),
    body: JSON.stringify({ draft_id: draftId, expected_revision: expectedRevision }),
  }));
}
