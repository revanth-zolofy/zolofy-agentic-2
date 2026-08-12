import { randomUUID } from 'node:crypto';

import {
  evaluatePublication,
  normalizeInputs,
  type CommerceContractV0,
  type CreateDraftQuoteResult,
  type RawInputs,
} from '../../../packages/opencommerce-core/src/index';
import { toCommerceContractV0 } from '../_lib/core-adapter';
import type { CoreProjectionReviewRecord } from '../_lib/core-review-store';
import type { CommerceContract } from '../_lib/types';
import { openCommerceDatabase } from './database';
import {
  PostgresContractRepository,
  PostgresEventRepository,
  PostgresQuoteRepository,
  PostgresRepositoryError,
} from './postgres-repositories';
import { CoreHttpError, isRecord } from './request-boundary';
import { operationFingerprint, runDurableCoreTransaction } from './unit-of-work';

const QUOTE_TTL_SECONDS = 900;

export type PublishedContractSummary = {
  readonly merchant_id: string;
  readonly contract_id: string;
  readonly version: number;
  readonly status: 'published';
  readonly contract_hash: string;
};

function publicationSummary(contract: CommerceContractV0): PublishedContractSummary {
  if (contract.status !== 'published') {
    throw new CoreHttpError(500, 'PUBLICATION_INCOMPLETE', 'Contract publication did not reach published status');
  }
  return {
    merchant_id: contract.merchant_id,
    contract_id: contract.contract_id,
    version: contract.version,
    status: contract.status,
    contract_hash: contract.contract_hash,
  };
}

function validatePublicationRequest(
  merchantId: string,
  legacyContractValue: unknown,
  flowKeyValue: unknown,
  reviewValue: unknown,
): { legacyContract: CommerceContract; flowKey: string; review: CoreProjectionReviewRecord } {
  if (!isRecord(legacyContractValue) || typeof legacyContractValue.merchantSlug !== 'string' || !isRecord(legacyContractValue.merchant)) {
    throw new CoreHttpError(400, 'INVALID_LEGACY_CONTRACT', 'legacyContract is required');
  }
  if (legacyContractValue.merchantSlug !== merchantId || legacyContractValue.merchant.slug !== merchantId) {
    throw new CoreHttpError(400, 'MERCHANT_SCOPE_MISMATCH', 'Route and Contract merchant identities must match');
  }
  if (typeof flowKeyValue !== 'string' || flowKeyValue.length === 0 || flowKeyValue.length > 128) {
    throw new CoreHttpError(400, 'INVALID_FLOW', 'An explicit flowKey is required');
  }
  const reviewedAt = isRecord(reviewValue) && typeof reviewValue.reviewed_at === 'string'
    ? reviewValue.reviewed_at
    : '';
  const parsedReviewedAt = Date.parse(reviewedAt);
  if (
    !isRecord(reviewValue) ||
    reviewValue.merchant_id !== merchantId ||
    reviewValue.legacy_version !== legacyContractValue.version ||
    reviewValue.flow_key !== flowKeyValue ||
    reviewValue.currency !== 'confirmed' ||
    reviewValue.generated_projection !== 'confirmed' ||
    !Number.isFinite(parsedReviewedAt) ||
    new Date(parsedReviewedAt).toISOString() !== reviewedAt
  ) {
    throw new CoreHttpError(422, 'PUBLICATION_REVIEW_REQUIRED', 'Explicit matching currency and generated-projection review evidence is required');
  }
  return {
    legacyContract: legacyContractValue as unknown as CommerceContract,
    flowKey: flowKeyValue,
    review: reviewValue as unknown as CoreProjectionReviewRecord,
  };
}

export async function publishLegacyContract(input: {
  readonly merchantId: string;
  readonly operationKey: string;
  readonly legacyContract: unknown;
  readonly flowKey: unknown;
  readonly review: unknown;
}): Promise<PublishedContractSummary> {
  const request = validatePublicationRequest(input.merchantId, input.legacyContract, input.flowKey, input.review);
  return runDurableCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'publish_contract',
      requestFingerprint: operationFingerprint({
        merchant_id: input.merchantId,
        legacy_contract: request.legacyContract,
        flow_key: request.flowKey,
        review: request.review,
      }),
      resultType: 'published_contract',
      resultReference: (result) => `${result.contract_id}:${result.version}:${result.contract_hash}`,
    },
    async ({ contracts }) => {
    const draft = await toCommerceContractV0(request.legacyContract, {
      flowKey: request.flowKey,
      quoteTtlSeconds: QUOTE_TTL_SECONDS,
      review: request.review,
    });
    const authority = evaluatePublication(draft);
    if (!authority.publishable) {
      throw new CoreHttpError(422, 'PUBLICATION_BLOCKED', 'Core publication authority gate rejected the Contract', {
        blockers: authority.blockers,
      });
    }
    const existing = await contracts.getContract(input.merchantId, draft.contract_id);
    if (
      existing !== null &&
      existing.version === draft.version &&
      existing.contract_hash === draft.contract_hash &&
      existing.status === 'published'
    ) {
      return publicationSummary(existing);
    }
    await contracts.putDraft(input.merchantId, draft);
    return publicationSummary(await contracts.publish(input.merchantId, draft.contract_id));
    },
  );
}

export async function createPublicDraftQuote(input: {
  readonly merchantId: string;
  readonly operationKey: string;
  readonly inputs: RawInputs;
}): Promise<CreateDraftQuoteResult> {
  return runDurableCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'create_quote',
      requestFingerprint: async ({ contracts }) => {
        const published = await contracts.getPublishedContract(input.merchantId);
        if (published === null) {
          throw new CoreHttpError(404, 'PUBLISHED_CONTRACT_NOT_FOUND', 'No authoritative published Core Contract exists for this merchant');
        }
        const semanticInputs = normalizeInputs(published.inputs, input.inputs);
        return operationFingerprint({ merchant_id: input.merchantId, semantic_inputs: semanticInputs });
      },
      resultType: 'create_draft_quote_result',
      resultReference: (result) => result.status === 'created' ? result.quote.quote_id : null,
    },
    async ({ contracts, service }) => {
    const published = await contracts.getPublishedContract(input.merchantId);
    if (published === null) {
      throw new CoreHttpError(404, 'PUBLISHED_CONTRACT_NOT_FOUND', 'No authoritative published Core Contract exists for this merchant');
    }
    const result = await service.createDraftQuote({
      merchantId: input.merchantId,
      contractId: published.contract_id,
      inputs: input.inputs,
      quoteId: `quote:${randomUUID()}`,
      operationKey: input.operationKey,
      now: Date.now(),
    });
    if (result.status === 'created' && result.quote.status !== 'needs_merchant_review') {
      throw new CoreHttpError(500, 'QUOTE_AUTHORITY_VIOLATION', 'Public Quote creation may only create needs_merchant_review Quotes');
    }
    return result;
    },
  );
}

export async function readCoreQuote(merchantId: string, quoteId: string) {
  const quote = await new PostgresQuoteRepository(openCommerceDatabase()).getQuote(merchantId, quoteId);
  if (quote === null) throw new CoreHttpError(404, 'QUOTE_NOT_FOUND', 'Quote was not found');
  return quote;
}

export async function readCoreQuoteEvents(merchantId: string, quoteId: string) {
  await readCoreQuote(merchantId, quoteId);
  return new PostgresEventRepository(openCommerceDatabase()).listEvents(merchantId, quoteId);
}

export async function readPublishedCoreContract(merchantId: string) {
  return new PostgresContractRepository(openCommerceDatabase()).getPublishedContract(merchantId);
}

export { PostgresRepositoryError };
