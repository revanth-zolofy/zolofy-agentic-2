import { randomUUID } from 'node:crypto';

import {
  evaluatePublication,
  normalizeInputs,
  resolve,
  type CommerceContractV0,
  type CreateCommerceSessionResult,
  type CreateDraftQuoteResult,
  type ExecutionAdapter,
  type ExecutionAdapterOutcome,
  type ExecutionAttempt,
  type ExecutionOutcomeResult,
  type IssueMandateResult,
  type MandateLifecycleResult,
  type MandateRecord,
  type QuoteOperationResult,
  type Quote,
  type CommerceEvent,
  type RawInputs,
  type ResolutionResult,
  type ReserveExecutionResult,
  type ValidateMandateResult,
} from '../../../packages/opencommerce-core/src/index';
import { toCommerceContractV0 } from '../_lib/core-adapter';
import type { CoreProjectionReviewRecord } from '../_lib/core-review-store';
import { compileDraftDocument } from '../_lib/draft-compiler';
import { bootstrapDraftDocumentFromPublished, emptyDraftDocument } from '../_lib/draft-schema';
import { publicationReadiness } from '../_lib/draft-provenance';
import {
  bootstrapMerchantProfile,
  parseMerchantProfile,
  type MerchantProfileDocument,
} from '../_lib/merchant-profile';
import type { CommerceContract } from '../_lib/types';
import { openCommerceDatabase } from './database';
import {
  createSessionAuthorizationGrant,
  verifySessionAuthorizationGrant,
  type SessionAuthorizationGrant,
} from './session-authorization';
import { mockExecutionAdapter } from './execution-adapters/mock-adapter';
import {
  PostgresContractRepository,
  PostgresEventRepository,
  PostgresExecutionRepository,
  PostgresMandateRepository,
  PostgresMerchantLabDraftRepository,
  PostgresMerchantProfileRepository,
  PostgresQuoteRepository,
  PostgresRepositoryError,
  PostgresSessionRepository,
  ensureMerchant,
  type MerchantLabDraftRecord,
  type MerchantProfileRecord,
} from './postgres-repositories';
import { CoreHttpError, isRecord } from './request-boundary';
import { operationFingerprint, runCoreTransaction, runDurableCoreTransaction } from './unit-of-work';

export const QUOTE_TTL_SECONDS = 900;

/** The contract lineage a brand-new Merchant Lab draft starts in, when the
 *  merchant has nothing published yet. Matches the `oc:<merchant>:<key>`
 *  shape `core-adapter.ts` already uses so both authoring paths address
 *  Contract rows the same way. */
function defaultContractId(merchantId: string): string {
  return `oc:${merchantId}:main`;
}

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

/**
 * The durable half of a public Session, safe to store in an operation receipt.
 * The raw grant is deliberately absent: a replayed receipt must never be able
 * to hand out a bearer secret.
 */
export type PublicCommerceSessionResult = CreateCommerceSessionResult & {
  readonly authorization?: {
    readonly quote_id: string;
    readonly expires_at: string;
  };
};

/** What the route returns: the durable result plus a one-time secret. */
export type PublicCommerceSessionResponse = PublicCommerceSessionResult & {
  /** Present only on the call that actually minted it. Never persisted. */
  readonly authorization_grant?: string;
};

export async function createPublicCommerceSession(input: {
  readonly merchantId: string;
  readonly operationKey: string;
  readonly intent: string;
  readonly inputs: RawInputs;
}): Promise<PublicCommerceSessionResponse> {
  // The secret lives only in this closure, for the lifetime of this request.
  let minted: SessionAuthorizationGrant | undefined;
  const durable = await runDurableCoreTransaction<PublicCommerceSessionResult>(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'create_session',
      requestFingerprint: async ({ contracts }) => {
        const published = await contracts.getPublishedContract(input.merchantId);
        if (published === null) {
          throw new CoreHttpError(404, 'PUBLISHED_CONTRACT_NOT_FOUND', 'No authoritative published Core Contract exists for this merchant');
        }
        return operationFingerprint({
          merchant_id: input.merchantId,
          contract_id: published.contract_id,
          contract_version: published.version,
          contract_hash: published.contract_hash,
          intent_snapshot: input.intent,
          input_snapshot: input.inputs,
        });
      },
      resultType: 'create_commerce_session_result',
      resultReference: (result) => result.session.session_id,
    },
    async ({ contracts, sessions, service }) => {
      const published = await contracts.getPublishedContract(input.merchantId);
      if (published === null) {
        throw new CoreHttpError(404, 'PUBLISHED_CONTRACT_NOT_FOUND', 'No authoritative published Core Contract exists for this merchant');
      }
      const now = Date.now();
      const result = await service.createCommerceSession({
        merchantId: input.merchantId,
        contractId: published.contract_id,
        contractVersion: published.version,
        contractHash: published.contract_hash,
        intent: input.intent,
        inputs: input.inputs,
        sessionId: `session:${randomUUID()}`,
        quoteId: `quote:${randomUUID()}`,
        operationKey: input.operationKey,
        now,
      });
      if (result.quote_result.status === 'created' && result.quote_result.quote.status !== 'needs_merchant_review') {
        throw new CoreHttpError(500, 'QUOTE_AUTHORITY_VIOLATION', 'Public Session creation may only create needs_merchant_review Quotes');
      }

      // A grant is only meaningful once the Session actually resolved to a
      // Quote. An unresolved Session has nothing to authorize.
      const quoteId = result.session.quote_id;
      if (result.session.state !== 'open' || quoteId === undefined) return result;

      const grant = createSessionAuthorizationGrant(now);
      await sessions.armSessionAuthorization(input.merchantId, result.session.session_id, {
        digest: grant.digest,
        expiresAt: grant.expires_at,
        quoteId,
      });
      minted = grant;
      return {
        ...result,
        authorization: { quote_id: quoteId, expires_at: grant.expires_at },
      };
    },
  );
  // Attached outside the durable result so the secret never reaches the
  // operation receipt. A replay runs no callback, so it carries no grant.
  return minted === undefined ? durable : { ...durable, authorization_grant: minted.grant };
}

export async function issueCoreMandate(input: {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly operationKey: string;
  readonly ttlSeconds: number;
}): Promise<IssueMandateResult> {
  return runDurableCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'issue_mandate',
      requestFingerprint: operationFingerprint({
        merchant_id: input.merchantId,
        session_id: input.sessionId,
        ttl_seconds: input.ttlSeconds,
      }),
      resultType: 'issue_mandate_result',
      resultReference: (result) => result.mandate.body.mandate_id,
    },
    async ({ service }) => service.issueMandate({
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      mandateId: `mandate:${randomUUID()}`,
      ttlSeconds: input.ttlSeconds,
      operationKey: input.operationKey,
      now: Date.now(),
    }),
  );
}

/**
 * Merchant approval of a resolved Quote.
 *
 * This is one half of a two-party gate and nothing more. Approval says the
 * merchant stands behind these exact commercial terms; it does not say anyone
 * agreed to transact them. Accordingly this path issues no Mandate, accepts
 * nothing on the buyer's behalf, and leaves any buyer authorization grant
 * exactly as it found it.
 *
 * Distinct from the legacy administrator Mandate route, which approves and
 * mandates in one step. That route is unchanged and remains available; this
 * one exists so the buyer path can be reached without it.
 */
export async function approveCoreQuote(input: {
  readonly merchantId: string;
  readonly quoteId: string;
  readonly operationKey: string;
}): Promise<QuoteOperationResult> {
  return runDurableCoreTransaction<QuoteOperationResult>(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'approve_quote',
      requestFingerprint: operationFingerprint({
        merchant_id: input.merchantId,
        quote_id: input.quoteId,
      }),
      resultType: 'approve_quote_result',
      resultReference: (result) => result.quote.quote_id,
    },
    async ({ quotes, sessions, service }) => {
      // Merchant-scoped read: a Quote belonging to another merchant is simply
      // not found, rather than reported as forbidden.
      const quote = await quotes.getQuote(input.merchantId, input.quoteId);
      if (quote === null) {
        throw new CoreHttpError(404, 'QUOTE_NOT_FOUND', 'Quote was not found');
      }

      // Approval is exactly one transition. A draft Quote is technically
      // transitionable to issued by Core, but it has not been through
      // resolution review and must not be approved here.
      if (quote.status !== 'needs_merchant_review') {
        throw new CoreHttpError(
          409,
          'QUOTE_NOT_AWAITING_REVIEW',
          `Only a Quote awaiting merchant review can be approved; this Quote is ${quote.status}`,
          { quote_status: quote.status },
        );
      }

      const now = Date.now();
      // Expiry is derived at read time, never stored, so a lapsed Quote still
      // carries a needs_merchant_review status and must be refused explicitly.
      if (now >= Date.parse(quote.expires_at)) {
        throw new CoreHttpError(
          409,
          'QUOTE_EXPIRED',
          'This Quote has expired and can no longer be approved; re-resolution is required',
          { expires_at: quote.expires_at },
        );
      }

      // Correlate onto the Session timeline so the trace stays whole.
      const session = await sessions.getSessionByQuote(input.merchantId, input.quoteId);

      // issueQuote re-verifies the published Contract, the exact contract hash
      // and that the total still equals the sum of its line items before it
      // grants any authority.
      return service.issueQuote({
        merchantId: input.merchantId,
        quoteId: input.quoteId,
        ...(session === null ? {} : { sessionId: session.session_id }),
        operationKey: input.operationKey,
        now,
      });
    },
  );
}

export type AuthorizeCoreSessionResult = {
  readonly session_id: string;
  readonly quote: Quote;
  readonly mandate: MandateRecord;
  readonly events: readonly CommerceEvent[];
  readonly authorized_at: string;
};

/**
 * The buyer authorization path: one transaction, all-or-nothing.
 *
 * Deliberately NOT a durable receipt operation. A receipt would replay a
 * stored success for a repeated Idempotency-Key without re-checking the grant,
 * which would defeat single use. The grant itself is the idempotency
 * mechanism: it can be spent exactly once, and a second attempt fails closed.
 *
 * Order matters. The grant is verified and spent before any commercial
 * decision is taken, so a caller who cannot prove they hold the secret never
 * reaches acceptance. Everything after that runs in the same transaction, so a
 * failure anywhere rolls the spend back and the buyer may retry.
 */
export async function authorizeCoreSession(input: {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly quoteId: string;
  readonly grant: string;
  readonly operationKey: string;
  readonly ttlSeconds: number;
}): Promise<AuthorizeCoreSessionResult> {
  return runCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    async ({ sessions, service }) => {
      const now = Date.now();

      // Locks the Session row, so a concurrent redemption serializes behind
      // this transaction instead of racing it.
      const authorization = await sessions.lockSessionAuthorization(input.merchantId, input.sessionId);
      if (authorization === null) {
        throw new CoreHttpError(404, 'SESSION_NOT_FOUND', 'Session was not found');
      }
      if (authorization.authorized_at !== null || authorization.digest === null) {
        throw new CoreHttpError(
          409,
          'AUTHORIZATION_ALREADY_USED',
          'This Session authorization has already been used; a fresh authorization is required',
        );
      }
      if (authorization.quote_id === null || authorization.expires_at === null) {
        throw new CoreHttpError(409, 'AUTHORIZATION_NOT_ARMED', 'This Session carries no buyer authorization');
      }

      // The caller must name the Quote. An authorization is never implicit
      // about what it is authorizing.
      if (authorization.quote_id !== input.quoteId) {
        throw new CoreHttpError(
          409,
          'AUTHORIZATION_QUOTE_MISMATCH',
          'The authorization is bound to a different Quote; a fresh authorization is required',
        );
      }

      const verification = verifySessionAuthorizationGrant(input.grant, authorization.digest, {
        now,
        expiresAt: authorization.expires_at,
      });
      if (!verification.valid) {
        // A wrong secret and an unarmed Session are reported identically, so a
        // caller cannot probe for which Sessions are authorizable.
        if (verification.reason === 'expired') {
          throw new CoreHttpError(
            401,
            'AUTHORIZATION_GRANT_EXPIRED',
            'This authorization has expired; a fresh authorization is required',
          );
        }
        throw new CoreHttpError(401, 'AUTHORIZATION_GRANT_INVALID', 'Authorization grant is not valid for this Session');
      }

      // The Session must still point at the Quote being authorized. A
      // re-resolved or replaced Quote invalidates the authorization.
      const session = await sessions.getSession(input.merchantId, input.sessionId);
      if (session === null || session.state !== 'open' || session.quote_id !== input.quoteId) {
        throw new CoreHttpError(
          409,
          'AUTHORIZATION_QUOTE_MISMATCH',
          'The Session no longer resolves to the authorized Quote; a fresh authorization is required',
        );
      }

      // Spend the grant before taking any commercial decision. Conditional on
      // the digest still being present, so a concurrent redemption that got
      // here first leaves this one with zero affected rows.
      const mandateId = `mandate:${randomUUID()}`;
      const spent = await sessions.consumeSessionAuthorization(input.merchantId, input.sessionId, {
        digest: authorization.digest,
        quoteId: input.quoteId,
        mandateId,
        authorizedAt: new Date(now).toISOString(),
      });
      if (!spent) {
        throw new CoreHttpError(
          409,
          'AUTHORIZATION_ALREADY_USED',
          'This Session authorization has already been used; a fresh authorization is required',
        );
      }

      // Buyer acceptance. Refuses a Quote still awaiting merchant review, a
      // lapsed Quote, and a Quote whose Contract has moved.
      const accepted = await service.acceptQuote({
        merchantId: input.merchantId,
        quoteId: input.quoteId,
        sessionId: input.sessionId,
        operationKey: input.operationKey,
        now,
      });

      const issued = await service.issueMandate({
        merchantId: input.merchantId,
        sessionId: input.sessionId,
        mandateId,
        ttlSeconds: input.ttlSeconds,
        operationKey: input.operationKey,
        now,
      });

      return {
        session_id: input.sessionId,
        quote: accepted.quote,
        mandate: issued.mandate,
        events: [accepted.event, ...issued.events],
        authorized_at: new Date(now).toISOString(),
      };
    },
  );
}

export async function readCoreMandate(merchantId: string, sessionId: string, mandateId: string) {
  const mandate = await new PostgresMandateRepository(openCommerceDatabase()).getMandate(merchantId, mandateId);
  if (mandate === null || mandate.body.session_id !== sessionId) {
    throw new CoreHttpError(404, 'MANDATE_NOT_FOUND', 'Mandate was not found');
  }
  return mandate;
}

export async function validateCoreMandate(input: {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly mandateId: string;
}): Promise<ValidateMandateResult> {
  return runCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    `validate:${input.mandateId}`,
    async ({ service }) => service.validateMandate({
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      mandateId: input.mandateId,
      now: Date.now(),
    }),
  );
}

export async function revokeCoreMandate(input: {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly mandateId: string;
  readonly operationKey: string;
}): Promise<MandateLifecycleResult> {
  return runDurableCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'revoke_mandate',
      requestFingerprint: operationFingerprint({
        merchant_id: input.merchantId,
        session_id: input.sessionId,
        mandate_id: input.mandateId,
      }),
      resultType: 'revoke_mandate_result',
      resultReference: (result) => result.mandate.body.mandate_id,
    },
    async ({ service }) => service.revokeMandate({
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      mandateId: input.mandateId,
      operationKey: input.operationKey,
      now: Date.now(),
    }),
  );
}

const ADAPTER_TIMEOUT_MILLISECONDS = 20_000;
const MAX_FAILURE_REASON_CHARS = 1024;

function ambiguous(failureCode: string, reason: string): ExecutionAdapterOutcome {
  return {
    status: 'in_doubt',
    failure_code: failureCode,
    failure_reason: reason.slice(0, MAX_FAILURE_REASON_CHARS),
  };
}

function adapterRequest(attempt: ExecutionAttempt) {
  return {
    execution_attempt_id: attempt.execution_attempt_id,
    merchant_id: attempt.merchant_id,
    session_id: attempt.session_id,
    quote_id: attempt.quote_id,
    mandate_id: attempt.mandate_id,
    amount_minor: attempt.total.amount_minor,
    currency: attempt.total.currency,
  };
}

/**
 * Call the adapter outside any database transaction.
 *
 * Every unknown outcome — a throw, a rejection, a timeout — becomes `in_doubt`,
 * never `failed`. Reporting an unknown outcome as a clean failure is what lets a
 * retry double-execute, so this function must never do it.
 */
async function callAdapter(
  adapter: ExecutionAdapter,
  attempt: ExecutionAttempt,
  operation: 'execute' | 'reconcile',
): Promise<ExecutionAdapterOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = adapterRequest(attempt);
    const timeout = new Promise<ExecutionAdapterOutcome>((resolve) => {
      timer = setTimeout(
        () => resolve(ambiguous('adapter_timeout', `Adapter ${operation} exceeded the deadline`)),
        ADAPTER_TIMEOUT_MILLISECONDS,
      );
    });
    const call = operation === 'execute' ? adapter.execute(request) : adapter.reconcile(request);
    return await Promise.race([call, timeout]);
  } catch (error) {
    return ambiguous(
      'adapter_error',
      `Adapter ${operation} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function readCoreExecution(
  merchantId: string,
  sessionId: string,
  mandateId: string,
  executionAttemptId: string,
): Promise<ExecutionAttempt> {
  const attempt = await new PostgresExecutionRepository(openCommerceDatabase())
    .getExecution(merchantId, executionAttemptId);
  if (attempt === null || attempt.session_id !== sessionId || attempt.mandate_id !== mandateId) {
    throw new CoreHttpError(404, 'EXECUTION_NOT_FOUND', 'Execution attempt was not found');
  }
  return attempt;
}

/**
 * Reserve -> dispatch -> finalize.
 *
 * The reservation commits before the adapter is called, and its
 * `execution_attempt_id` is the provider idempotency key. Replaying the same
 * Idempotency-Key replays the reservation receipt and re-reads durable state: a
 * terminal attempt is returned as-is, and an in_doubt attempt is never
 * re-dispatched.
 */
export async function executeCoreMandate(input: {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly mandateId: string;
  readonly operationKey: string;
  readonly adapter?: ExecutionAdapter;
}): Promise<ExecutionOutcomeResult> {
  const sql = openCommerceDatabase();
  const adapter = input.adapter ?? mockExecutionAdapter;

  // Phase A — reserve. Durable and receipt-idempotent before any dispatch.
  const reserved = await runDurableCoreTransaction<ReserveExecutionResult>(
    sql,
    input.merchantId,
    input.operationKey,
    {
      operationType: 'execute_mandate',
      requestFingerprint: operationFingerprint({
        merchant_id: input.merchantId,
        session_id: input.sessionId,
        mandate_id: input.mandateId,
        adapter_id: adapter.adapterId,
      }),
      resultType: 'reserve_execution_result',
      resultReference: (result) => result.execution.execution_attempt_id,
    },
    async ({ service }) => service.reserveExecution({
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      mandateId: input.mandateId,
      executionAttemptId: `exec:${randomUUID()}`,
      adapterId: adapter.adapterId,
      operationKey: input.operationKey,
      now: Date.now(),
    }),
  );

  // The receipt holds the reservation snapshot; durable state may have moved on.
  const current = await readCoreExecution(
    input.merchantId,
    input.sessionId,
    input.mandateId,
    reserved.execution.execution_attempt_id,
  );
  if (current.state !== 'pending') {
    // Already resolved, or in doubt and awaiting reconciliation. Never dispatch again.
    return { execution: current, events: [], replayed: true };
  }

  // Phase B — dispatch. No transaction is held across this call.
  const outcome = await callAdapter(adapter, current, 'execute');

  // Phase C — finalize under a compare-and-set on the open attempt.
  return runCoreTransaction(
    sql,
    input.merchantId,
    input.operationKey,
    async ({ service }) => service.finalizeExecution({
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      mandateId: input.mandateId,
      executionAttemptId: current.execution_attempt_id,
      outcome,
      operationKey: input.operationKey,
      now: Date.now(),
    }),
  );
}

/**
 * Resolve an in_doubt attempt by QUERYING the adapter with the same
 * `execution_attempt_id`. Never dispatches new work.
 */
export async function reconcileCoreExecution(input: {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly mandateId: string;
  readonly executionAttemptId: string;
  readonly operationKey: string;
  readonly adapter?: ExecutionAdapter;
}): Promise<ExecutionOutcomeResult> {
  const sql = openCommerceDatabase();
  const adapter = input.adapter ?? mockExecutionAdapter;
  const current = await readCoreExecution(
    input.merchantId,
    input.sessionId,
    input.mandateId,
    input.executionAttemptId,
  );
  if (current.state !== 'in_doubt') {
    if (current.state === 'pending') {
      throw new CoreHttpError(
        409,
        'EXECUTION_NOT_IN_DOUBT',
        'Only an in_doubt attempt can be reconciled; this attempt is still pending',
      );
    }
    // Already resolved: return the durable answer rather than re-querying.
    return { execution: current, events: [], replayed: true };
  }

  const outcome = await callAdapter(adapter, current, 'reconcile');
  return runCoreTransaction(
    sql,
    input.merchantId,
    input.operationKey,
    async ({ service }) => service.reconcileExecution({
      merchantId: input.merchantId,
      sessionId: input.sessionId,
      mandateId: input.mandateId,
      executionAttemptId: current.execution_attempt_id,
      outcome,
      operationKey: input.operationKey,
      now: Date.now(),
    }),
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

export async function readCoreSession(merchantId: string, sessionId: string) {
  const session = await new PostgresSessionRepository(openCommerceDatabase()).getSession(merchantId, sessionId);
  if (session === null) throw new CoreHttpError(404, 'SESSION_NOT_FOUND', 'Session was not found');
  return session;
}

export async function readCoreSessionTrace(merchantId: string, sessionId: string) {
  const session = await readCoreSession(merchantId, sessionId);
  const events = await new PostgresEventRepository(openCommerceDatabase()).listSessionEvents(merchantId, sessionId);
  if (events.some((event) => event.session_id !== sessionId)) {
    throw new CoreHttpError(500, 'SESSION_TRACE_CORRUPT', 'Session trace contains an event outside the requested Session');
  }
  return { session, events };
}

export async function readPublishedCoreContract(merchantId: string) {
  return new PostgresContractRepository(openCommerceDatabase()).getPublishedContract(merchantId);
}

/** Create the merchant row if it does not exist yet. Needed before
 *  attaching anything merchant-scoped -- a media asset, for instance -- to
 *  a merchant who has not saved a draft or a profile yet. */
export async function ensureMerchantExists(merchantId: string): Promise<void> {
  await ensureMerchant(openCommerceDatabase(), merchantId);
}

/* ------------------------------------------------------------------ */
/*  Merchant Business Profile — presentation + authoring metadata.       */
/*                                                                     */
/*  Read and written entirely outside the Contract lifecycle. Saving a  */
/*  profile publishes nothing, compiles nothing, hashes nothing and     */
/*  touches no Core repository; it holds how commerce looks plus        */
/*  vertical/capability metadata that shapes authoring screens only.    */
/* ------------------------------------------------------------------ */

/**
 * The merchant's profile, creating it if this merchant has never had one.
 *
 * ADMIN PATH ONLY — it writes. The first creation is bootstrapped from the
 * published Contract's non-commercial `metadata`, so a merchant who
 * arrived from a website import or an earlier build keeps the name and
 * location they already had. After that one copy, contract metadata is
 * never consulted for presentation again: the profile is the source of
 * truth, and editing it is the only way to change what a buyer sees.
 */
export async function getOrCreateMerchantProfile(merchantId: string): Promise<MerchantProfileRecord> {
  const profiles = new PostgresMerchantProfileRepository(openCommerceDatabase());
  const existing = await profiles.getProfile(merchantId);
  if (existing !== null) return existing;
  const published = await readPublishedCoreContract(merchantId);
  return profiles.ensureProfile(merchantId, bootstrapMerchantProfile(published?.metadata));
}

/** Pure read. Returns null for a merchant with no profile row — which is
 *  also, correctly, a merchant whose Vibe Shopping surface is not public. */
export async function readMerchantProfile(merchantId: string): Promise<MerchantProfileRecord | null> {
  return new PostgresMerchantProfileRepository(openCommerceDatabase()).getProfile(merchantId);
}

export async function saveMerchantProfile(input: {
  readonly merchantId: string;
  readonly document: unknown;
}): Promise<MerchantProfileRecord> {
  return new PostgresMerchantProfileRepository(openCommerceDatabase()).saveProfile({
    merchantId: input.merchantId,
    document: parseMerchantProfile(input.document),
  });
}

/* ------------------------------------------------------------------ */
/*  What makes /vibe/[merchantSlug] a public surface.                   */
/* ------------------------------------------------------------------ */

export type PublicVibeExperience = {
  readonly contract: CommerceContractV0;
  readonly profile: MerchantProfileDocument;
};

/**
 * The single gate every public Vibe Shopping entry point goes through.
 *
 * TWO conditions, both required, neither implying the other:
 *
 *   1. the merchant has PUBLISHED commerce — without it there is nothing
 *      deterministic to resolve, and a buyer surface with no contract
 *      behind it could only invent commerce;
 *   2. the merchant has ENABLED Vibe Shopping in their Business Profile —
 *      an explicit decision to expose a buyer-facing experience, made
 *      separately from the decision to publish a price list.
 *
 * Returns null when either is missing, and does not say which: a buyer
 * hitting a slug learns only that there is nothing here, not whether some
 * merchant has unpublished commerce behind it.
 *
 * There is no merchant allow-list, no demo slug and no special case. A
 * merchant created five minutes ago passes this gate on exactly the same
 * terms as one that has existed since launch.
 */
export async function readPublicVibeExperience(
  merchantId: string,
): Promise<PublicVibeExperience | null> {
  const [contract, profile] = await Promise.all([
    readPublishedCoreContract(merchantId),
    readMerchantProfile(merchantId),
  ]);
  if (contract === null) return null;
  if (profile === null || !profile.document.vibe_enabled) return null;
  return { contract, profile: profile.document };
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
 * A merchant's PRESENTATION ONLY, for buyer surfaces that are reached by
 * holding something merchant-scoped — an offer link, a session — rather
 * than by browsing.
 *
 * PRESENTATION, AND NOTHING ELSE. No prices, no offerings, no inputs, no
 * policies, no contract and no `vibe_enabled`: a brand read must not
 * become a way to learn what a merchant sells or whether their buyer
 * surface is switched on.
 *
 * Gated on PUBLISHED COMMERCE, and deliberately NOT on `vibe_enabled`.
 * Vibe Shopping is a distribution decision about one surface; whether an
 * offer this merchant already minted carries their logo is not downstream
 * of it. Returns null for a merchant with nothing published, so a slug
 * that is not doing commerce reveals nothing at all.
 */
export async function readPublicMerchantBrand(
  merchantId: string,
): Promise<PublicMerchantBrand | null> {
  const [contract, profile] = await Promise.all([
    readPublishedCoreContract(merchantId),
    readMerchantProfile(merchantId),
  ]);
  if (contract === null) return null;
  const document = profile?.document;
  return {
    merchant_id: merchantId,
    display_name: document?.display_name ?? merchantId,
    ...(document?.location === undefined ? {} : { location: document.location }),
    ...(document?.logo_image_url === undefined ? {} : { logo_image: document.logo_image_url }),
    ...(document?.cover_image_url === undefined ? {} : { cover_image: document.cover_image_url }),
    ...(document?.accent_color === undefined ? {} : { accent_color: document.accent_color }),
  };
}

/* ------------------------------------------------------------------ */
/*  Merchant Lab — persisted authoring drafts.                         */
/*                                                                     */
/*  MERCHANT LAB != OPENCOMMERCE CORE. These functions read and write   */
/*  a draft row, which carries no runtime authority by itself. The      */
/*  only place a draft's content ever reaches Core's own Contract       */
/*  ledger is publishMerchantLabDraft, through the exact same           */
/*  contracts.putDraft / contracts.publish repository methods every     */
/*  other publication path in this file already uses.                  */
/* ------------------------------------------------------------------ */

export type MerchantLabWorkspace = {
  readonly published: CommerceContractV0 | null;
  readonly draft: MerchantLabDraftRecord;
  /** Presentation and distribution, loaded alongside the draft so the
   *  workspace opens with everything the merchant edits. Saved through its
   *  own endpoint, on its own lifecycle — never by publishing. */
  readonly profile: MerchantProfileRecord;
};

/**
 * The merchant's current workspace: whatever is published (if anything),
 * plus their one open authoring draft for that same contract lineage,
 * creating it — bootstrapped losslessly from the published contract's own
 * fields — if none exists yet. Safe to call on every page load: creating a
 * draft is idempotent, and reading is side-effect-free otherwise.
 */
export async function getOrCreateMerchantLabWorkspace(merchantId: string): Promise<MerchantLabWorkspace> {
  const drafts = new PostgresMerchantLabDraftRepository(openCommerceDatabase());
  const published = await readPublishedCoreContract(merchantId);
  const contractId = published?.contract_id ?? defaultContractId(merchantId);
  const profile = await getOrCreateMerchantProfile(merchantId);

  const existing = await drafts.getOpenDraft(merchantId, contractId);
  if (existing !== null) return { published, draft: existing, profile };

  const document = published === null
    ? emptyDraftDocument(contractId, 'USD')
    : bootstrapDraftDocumentFromPublished(published);

  const created = await drafts.createDraft({
    merchantId,
    draftId: `mld:${randomUUID()}`,
    contractId,
    baseVersion: published?.version ?? null,
    baseContractHash: published?.contract_hash ?? null,
    document,
  });
  return { published, draft: created, profile };
}

export async function saveMerchantLabDraft(input: {
  readonly merchantId: string;
  readonly draftId: string;
  readonly expectedRevision: number;
  readonly document: MerchantLabDraftRecord['document'];
}): Promise<MerchantLabDraftRecord> {
  return new PostgresMerchantLabDraftRepository(openCommerceDatabase()).saveDraft(input);
}

/**
 * Test Resolution against the draft, not the published contract.
 *
 * Compiles the draft exactly as publication would, then calls Core's own
 * pure resolver directly — no Quote, no Session, no Event, nothing
 * persisted. A dry run has to use the same deterministic code publication
 * will use, or it proves nothing; it must also leave no trace, because it
 * is testing a definition that has not been authorized to become commerce
 * yet.
 */
export async function testResolveMerchantLabDraft(input: {
  readonly merchantId: string;
  readonly draftId: string;
  readonly inputs: RawInputs;
}): Promise<{ readonly contract: CommerceContractV0; readonly result: ResolutionResult }> {
  const draft = await new PostgresMerchantLabDraftRepository(openCommerceDatabase())
    .getDraftById(input.merchantId, input.draftId);
  if (draft === null) throw new CoreHttpError(404, 'DRAFT_NOT_FOUND', 'Draft was not found');
  const now = new Date().toISOString();
  const contract = await compileDraftDocument(draft.document, {
    merchantId: input.merchantId,
    version: (draft.base_version ?? 0) + 1,
    createdAt: draft.created_at,
    updatedAt: now,
  });
  return { contract, result: resolve(contract, input.inputs) };
}

export type PublishMerchantLabDraftResult = PublishedContractSummary & {
  readonly draft_id: string;
};

/**
 * Compile, hash, validate and publish a Merchant Lab draft as the next
 * Contract version. Every step happens in one durable transaction: if
 * anything fails — compilation, validation, the publication authority
 * gate, a concurrent revision change — nothing is written, and whatever
 * was previously published (v41, for Walkthrough Inn) remains exactly as
 * it was.
 */
export async function publishMerchantLabDraft(input: {
  readonly merchantId: string;
  readonly draftId: string;
  readonly expectedRevision: number;
  readonly operationKey: string;
}): Promise<PublishMerchantLabDraftResult> {
  return runDurableCoreTransaction(
    openCommerceDatabase(),
    input.merchantId,
    input.operationKey,
    {
      operationType: 'publish_merchant_lab_draft',
      requestFingerprint: operationFingerprint({
        merchant_id: input.merchantId,
        draft_id: input.draftId,
        expected_revision: input.expectedRevision,
      }),
      resultType: 'published_merchant_lab_draft',
      resultReference: (result) => `${result.contract_id}:${result.version}:${result.contract_hash}`,
    },
    async ({ contracts, drafts }) => {
      const draft = await drafts.getDraftByIdForUpdate(input.merchantId, input.draftId);
      if (draft === null) {
        throw new CoreHttpError(404, 'DRAFT_NOT_FOUND', 'Draft was not found');
      }
      if (draft.status !== 'open') {
        throw new CoreHttpError(409, 'DRAFT_REVISION_CONFLICT', 'This draft is no longer open for editing');
      }
      if (draft.revision !== input.expectedRevision) {
        throw new CoreHttpError(409, 'DRAFT_REVISION_CONFLICT', 'This draft changed elsewhere. Reload before publishing.');
      }

      /* Authority gate #1, on the AUTHORING document: an importer proposed
       * this commerce and no merchant has stood behind it yet — either the
       * individual values, or the generated structure that decides how they
       * are used, or both. Core's own gate (below) cannot see any of it,
       * because authoring review deliberately never becomes contract
       * content — so if this check were skipped, an unreviewed scraped price
       * would compile to a merchant-authored one and publish clean. */
      const readiness = publicationReadiness(draft.document);
      if (!readiness.ready) {
        const reasons: string[] = [];
        if (readiness.unconfirmedValues.length > 0) {
          reasons.push(`${readiness.unconfirmedValues.length} imported commercial value(s) unconfirmed`);
        }
        if (readiness.structureReviewRequired) {
          reasons.push('the imported commerce structure has not been reviewed');
        }
        throw new CoreHttpError(
          422,
          'DRAFT_REVIEW_REQUIRED',
          `Publication blocked: ${reasons.join('; ')}`,
          {
            structure_review_required: readiness.structureReviewRequired,
            unconfirmed: readiness.unconfirmedValues.map((value) => ({
              pointer: value.pointer,
              offering: value.itemId,
              field: value.fieldKey,
              label: `${value.typeLabel} · ${value.fieldLabel}`,
            })),
          },
        );
      }

      const latest = await contracts.getContract(input.merchantId, draft.contract_id);
      const nextVersion = (latest?.version ?? 0) + 1;
      const now = new Date().toISOString();

      const compiled = await compileDraftDocument(draft.document, {
        merchantId: input.merchantId,
        version: nextVersion,
        createdAt: draft.created_at,
        updatedAt: now,
      });

      const authority = evaluatePublication(compiled);
      if (!authority.publishable) {
        throw new CoreHttpError(422, 'PUBLICATION_BLOCKED', 'Core publication authority gate rejected the Contract', {
          blockers: authority.blockers,
        });
      }

      await contracts.putDraft(input.merchantId, compiled);
      const published = await contracts.publish(input.merchantId, compiled.contract_id);
      await drafts.markPublished({
        merchantId: input.merchantId,
        draftId: input.draftId,
        expectedRevision: input.expectedRevision,
        publishedVersion: published.version,
        publishedAt: now,
      });

      return { ...publicationSummary(published), draft_id: input.draftId };
    },
  );
}

export { PostgresRepositoryError };
