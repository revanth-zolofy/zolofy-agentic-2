import { randomUUID } from 'node:crypto';

import {
  evaluatePublication,
  normalizeInputs,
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
  type ReserveExecutionResult,
  type ValidateMandateResult,
} from '../../../packages/opencommerce-core/src/index';
import { toCommerceContractV0 } from '../_lib/core-adapter';
import type { CoreProjectionReviewRecord } from '../_lib/core-review-store';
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
  PostgresQuoteRepository,
  PostgresRepositoryError,
  PostgresSessionRepository,
} from './postgres-repositories';
import { CoreHttpError, isRecord } from './request-boundary';
import { operationFingerprint, runCoreTransaction, runDurableCoreTransaction } from './unit-of-work';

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

export { PostgresRepositoryError };
