import { loadContract } from '../contract/validate.ts';
import { evaluatePublication } from '../contract/publication.ts';
import type { CommerceContractV0 } from '../contract/types.ts';
import { createEvent, type CreateEventOptions } from '../events/factory.ts';
import type { CommerceEvent, EventPayload, EventType } from '../events/types.ts';
import {
  createMandateBody,
  createMandateRecord,
  digestMandateBody,
  consumeMandate as transitionMandateToConsumed,
  expireMandate as transitionMandateToExpired,
  revokeMandate as transitionMandateToRevoked,
} from '../mandate/index.ts';
import type { MandateRecord } from '../mandate/types.ts';
import {
  doubtExecutionAttempt,
  failExecutionAttempt,
  isTerminalExecutionState,
  reserveExecutionAttempt,
  succeedExecutionAttempt,
} from '../execution/index.ts';
import type { ExecutionAttempt } from '../execution/types.ts';
import { sumMoney } from '../money/amount.ts';
import { applyQuoteEdits } from '../quote/edit.ts';
import { QuoteMutationError } from '../quote/errors.ts';
import { createQuote } from '../quote/factory.ts';
import {
  acceptQuote as transitionToAccepted,
  canTransition,
  effectiveQuoteStatus,
  issueQuote as transitionToIssued,
  rejectQuote as transitionToRejected,
} from '../quote/lifecycle.ts';
import type { Quote } from '../quote/types.ts';
import { resolve } from '../resolver/resolve.ts';
import type { UnresolvableReason } from '../resolver/types.ts';
import { completeSession, createSession } from '../session/factory.ts';
import { ApplicationServiceError } from './errors.ts';
import type {
  ConsumeMandateRequest,
  CreateCommerceSessionRequest,
  CreateCommerceSessionResult,
  CreateDraftQuoteRequest,
  CreateDraftQuoteResult,
  EditDraftQuoteRequest,
  EditDraftQuoteResult,
  ExecutionOutcomeResult,
  FinalizeExecutionRequest,
  IssueMandateRequest,
  IssueMandateResult,
  MandateLifecycleResult,
  MandateOperationRequest,
  OpenCommerceServiceDependencies,
  QuoteOperationRequest,
  QuoteOperationResult,
  ReconcileExecutionRequest,
  ReserveExecutionRequest,
  ReserveExecutionResult,
  ValidateMandateRequest,
  ValidateMandateResult,
} from './types.ts';

function eventKey(operationKey: string, phase: string): string {
  return `${operationKey}:${phase}`;
}

export class OpenCommerceService {
  private readonly dependencies: OpenCommerceServiceDependencies;

  constructor(dependencies: OpenCommerceServiceDependencies) {
    this.dependencies = dependencies;
  }

  private async verifiedContract(
    merchantId: string,
    contract: CommerceContractV0 | null,
  ): Promise<CommerceContractV0> {
    if (contract === null) {
      throw new ApplicationServiceError('CONTRACT_NOT_FOUND', 'Commerce Contract was not found');
    }
    if (contract.merchant_id !== merchantId) {
      throw new ApplicationServiceError(
        'MERCHANT_SCOPE_MISMATCH',
        `Contract belongs to "${contract.merchant_id}", not "${merchantId}"`,
      );
    }
    const loaded = await loadContract(contract, this.dependencies.hasher);
    if (!loaded.ok) {
      throw new ApplicationServiceError(
        'CONTRACT_INVALID',
        'Commerce Contract failed structural or hash verification',
        { issues: loaded.issues },
      );
    }
    return loaded.value;
  }

  private async append(
    merchantId: string,
    operationKey: string,
    ordinal: number,
    phase: string,
    type: EventType,
    payload: EventPayload,
    now: number,
    quoteId?: string,
    sessionId?: string,
    mandateId?: string,
  ): Promise<{ readonly event: CommerceEvent; readonly replayed: boolean }> {
    const idempotencyKey = eventKey(operationKey, phase);
    const options: CreateEventOptions = {
      eventId: this.dependencies.eventId(operationKey, ordinal, type),
      merchantId,
      type,
      payload,
      now,
      idempotencyKey,
      ...(quoteId === undefined ? {} : { quoteId }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(mandateId === undefined ? {} : { mandateId }),
    };
    const result = await this.dependencies.events.appendEvent(
      merchantId,
      createEvent(options),
      idempotencyKey,
    );
    return { event: result.event, replayed: !result.appended };
  }

  private async quoteForMerchant(merchantId: string, quoteId: string): Promise<Quote> {
    const quote = await this.dependencies.quotes.getQuote(merchantId, quoteId);
    if (quote === null) {
      throw new ApplicationServiceError('QUOTE_NOT_FOUND', `Quote "${quoteId}" was not found`);
    }
    if (quote.merchant_id !== merchantId) {
      throw new ApplicationServiceError(
        'MERCHANT_SCOPE_MISMATCH',
        `Quote belongs to "${quote.merchant_id}", not "${merchantId}"`,
      );
    }
    return quote;
  }

  private requireMandates() {
    if (this.dependencies.mandates === undefined) {
      throw new ApplicationServiceError(
        'MANDATE_AUTHORITY_UNAVAILABLE',
        'Mandate repository is not configured',
      );
    }
    return this.dependencies.mandates;
  }

  private requireMandateAuthority() {
    if (this.dependencies.hasher === undefined || this.dependencies.mandateAuthorization === undefined) {
      throw new ApplicationServiceError(
        'MANDATE_AUTHORITY_UNAVAILABLE',
        'Core Mandate hashing and merchant authorization are not configured',
      );
    }
    return {
      hasher: this.dependencies.hasher,
      authorization: this.dependencies.mandateAuthorization,
    };
  }

  private requireExecutions() {
    if (this.dependencies.executions === undefined) {
      throw new ApplicationServiceError(
        'EXECUTION_AUTHORITY_UNAVAILABLE',
        'Execution repository is not configured',
      );
    }
    return this.dependencies.executions;
  }

  private async sessionForMandate(merchantId: string, sessionId: string) {
    const session = await this.dependencies.sessions.getSession(merchantId, sessionId);
    if (session === null) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate Session was not found');
    }
    if (session.merchant_id !== merchantId || session.state !== 'open' || session.quote_id === undefined) {
      throw new ApplicationServiceError(
        'MANDATE_BINDING_MISMATCH',
        'Mandates require an open Session with a linked Quote',
      );
    }
    return session;
  }

  private async canonicalMandateBindings(
    merchantId: string,
    sessionId: string,
    now: number,
    options: { readonly enforceQuoteExpiry?: boolean } = {},
  ) {
    const enforceQuoteExpiry = options.enforceQuoteExpiry ?? true;
    const session = await this.sessionForMandate(merchantId, sessionId);
    const quoteId = session.quote_id;
    if (quoteId === undefined) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate Session has no linked Quote');
    }
    const quote = await this.quoteForMerchant(merchantId, quoteId);
    if (enforceQuoteExpiry && effectiveQuoteStatus(quote, now) === 'expired') {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate Quote is expired');
    }
    if (
      quote.merchant_id !== merchantId ||
      quote.quote_id !== session.quote_id ||
      quote.contract_id !== session.contract_id ||
      quote.contract_version !== session.contract_version ||
      quote.contract_hash !== session.contract_hash ||
      quote.total.currency !== quote.currency
    ) {
      throw new ApplicationServiceError(
        'MANDATE_BINDING_MISMATCH',
        'Session and Quote bindings do not match exactly',
      );
    }
    const contract = await this.dependencies.contracts.getExactContractVersion(
      merchantId,
      session.contract_id,
      session.contract_version,
      session.contract_hash,
    );
    const verified = await this.verifiedContract(merchantId, contract);
    if (
      verified.contract_id !== session.contract_id ||
      verified.version !== session.contract_version ||
      verified.contract_hash !== session.contract_hash
    ) {
      throw new ApplicationServiceError(
        'MANDATE_BINDING_MISMATCH',
        'Stored Contract does not match Session binding',
      );
    }
    return { session, quote, contract: verified };
  }

  private async expireIfReached(
    merchantId: string,
    operationKey: string,
    ordinal: number,
    mandate: MandateRecord,
    now: number,
  ): Promise<{ readonly mandate: MandateRecord; readonly event?: CommerceEvent; readonly replayed: boolean }> {
    if (mandate.status !== 'active' || now < Date.parse(mandate.body.expires_at)) {
      return { mandate, replayed: false };
    }
    const expired = transitionMandateToExpired(mandate, new Date(now).toISOString());
    await this.requireMandates().transitionMandate(merchantId, expired);
    const appended = await this.append(
      merchantId,
      operationKey,
      ordinal,
      'mandate_expired',
      'mandate_expired',
      { status: 'expired' },
      now,
      expired.body.quote_id,
      expired.body.session_id,
      expired.body.mandate_id,
    );
    return { mandate: expired, event: appended.event, replayed: appended.replayed };
  }

  private async priorMerchantOperationEvent(
    merchantId: string,
    operationKey: string,
    phase: string,
  ): Promise<CommerceEvent | undefined> {
    const expectedKey = eventKey(operationKey, phase);
    const events = await this.dependencies.events.listEvents(merchantId);
    return events.find((event) => event.idempotency_key === expectedKey);
  }

  private async priorOperationEvent(
    merchantId: string,
    quoteId: string,
    operationKey: string,
    phase: string,
  ): Promise<CommerceEvent | undefined> {
    const event = await this.priorMerchantOperationEvent(merchantId, operationKey, phase);
    if (event !== undefined && event.quote_id !== quoteId) {
      throw new ApplicationServiceError(
        'IDEMPOTENCY_CONFLICT',
        `Operation key "${operationKey}" is already bound to Quote "${String(event.quote_id)}"`,
        { details: { expected_quote_id: quoteId, existing_quote_id: event.quote_id ?? null } },
      );
    }
    return event;
  }

  private async priorMandateOperationEvent(
    merchantId: string,
    operationKey: string,
    phase: 'mandate_consumed' | 'mandate_expired' | 'mandate_revoked',
    mandate: MandateRecord,
  ): Promise<CommerceEvent | undefined> {
    const event = await this.priorMerchantOperationEvent(merchantId, operationKey, phase);
    if (event === undefined) return undefined;
    if (
      event.mandate_id !== mandate.body.mandate_id ||
      event.session_id !== mandate.body.session_id ||
      event.quote_id !== mandate.body.quote_id
    ) {
      throw new ApplicationServiceError(
        'IDEMPOTENCY_CONFLICT',
        `Operation key "${operationKey}" is already bound to another Mandate lifecycle event`,
        {
          details: {
            expected_mandate_id: mandate.body.mandate_id,
            existing_mandate_id: event.mandate_id ?? null,
            expected_session_id: mandate.body.session_id,
            existing_session_id: event.session_id ?? null,
            expected_quote_id: mandate.body.quote_id,
            existing_quote_id: event.quote_id ?? null,
          },
        },
      );
    }
    return event;
  }

  /**
   * The price-authority gate. Re-verifies, against live stored state, that the
   * merchant's own deterministic logic still stands behind this Quote's exact
   * numbers before anyone is bound to them.
   *
   * Every path that grants authority over a price runs this: merchant issuance
   * and buyer acceptance alike. Nothing here recomputes a price — it only
   * refuses to let a price stand when the authority underneath it has moved.
   */
  private async assertQuoteStillAuthoritative(merchantId: string, quote: Quote): Promise<void> {
    const storedCurrent = await this.dependencies.contracts.getPublishedContract(merchantId);
    if (storedCurrent === null) {
      throw new ApplicationServiceError(
        'CONTRACT_NOT_PUBLISHED',
        'The merchant has no current published Commerce Contract',
      );
    }
    const current = await this.verifiedContract(merchantId, storedCurrent);
    if (current.status !== 'published') {
      throw new ApplicationServiceError(
        'CONTRACT_NOT_PUBLISHED',
        'The current Commerce Contract is not published',
      );
    }

    const authority = evaluatePublication(current);
    if (!authority.publishable) {
      throw new ApplicationServiceError(
        'CONTRACT_NOT_AUTHORIZED',
        'The current Commerce Contract contains commercially influential values without merchant authority',
        { details: { blockers: authority.blockers } },
      );
    }

    if (current.contract_hash !== quote.contract_hash) {
      throw new ApplicationServiceError(
        'CONTRACT_CHANGED',
        'The Commerce Contract changed after this Quote was resolved; re-resolution is required',
        {
          details: {
            quote_contract_hash: quote.contract_hash,
            current_contract_hash: current.contract_hash,
          },
        },
      );
    }

    if (quote.total.currency !== quote.currency) {
      throw new ApplicationServiceError(
        'QUOTE_TOTAL_INVALID',
        'Quote total currency does not match the Quote currency',
      );
    }

    let derived;
    try {
      derived = sumMoney(quote.currency, quote.line_items.map((line) => line.amount));
    } catch {
      throw new ApplicationServiceError(
        'QUOTE_TOTAL_INVALID',
        'Quote line items cannot be summed in the Quote currency',
      );
    }
    if (derived.amount_minor !== quote.total.amount_minor) {
      throw new ApplicationServiceError(
        'QUOTE_TOTAL_INVALID',
        'Quote total does not equal the sum of its line items',
      );
    }
  }

  private async assertMandateReadyForConsumption(
    merchantId: string,
    sessionId: string,
    mandate: MandateRecord,
    now: number,
  ): Promise<void> {
    const authority = this.requireMandateAuthority();
    if (mandate.status !== 'active') {
      throw new ApplicationServiceError('MANDATE_NOT_ACTIVE', `Mandate is ${mandate.status}`);
    }
    const { session, quote, contract } = await this.canonicalMandateBindings(
      merchantId,
      sessionId,
      now,
      { enforceQuoteExpiry: false },
    );
    // A Mandate is issued against an issued Quote, but the buyer may accept
    // that Quote afterwards. Acceptance is forward progress, not invalidation,
    // so both statuses keep the Mandate consumable. Comparing the effective
    // status back to the persisted one still rejects a lapsed issued Quote,
    // while an accepted Quote never expires — time cannot undo a decision.
    const effective = effectiveQuoteStatus(quote, now);
    if (
      (quote.status !== 'issued' && quote.status !== 'accepted') ||
      effective !== quote.status ||
      contract.status !== 'published' ||
      mandate.body.merchant_id !== merchantId ||
      mandate.body.session_id !== session.session_id ||
      mandate.body.quote_id !== quote.quote_id ||
      mandate.body.contract_id !== contract.contract_id ||
      mandate.body.contract_version !== contract.version ||
      mandate.body.contract_hash !== contract.contract_hash ||
      mandate.body.total.amount_minor !== quote.total.amount_minor ||
      mandate.body.total.currency !== quote.total.currency ||
      mandate.body.total.currency !== quote.currency
    ) {
      throw new ApplicationServiceError(
        'MANDATE_BINDING_MISMATCH',
        'Mandate is not bound to the canonical active Session, issued or accepted Quote, Contract, and total',
      );
    }
    const digest = await digestMandateBody(mandate.body, authority.hasher);
    if (digest !== mandate.body_digest) {
      throw new ApplicationServiceError('MANDATE_AUTHORIZATION_INVALID', 'Mandate body digest is invalid');
    }
    const authorized = await authority.authorization.verifyCoreMandate(
      mandate.body,
      mandate.body_digest,
      mandate.merchant_authorization,
    );
    if (!authorized) {
      throw new ApplicationServiceError('MANDATE_AUTHORIZATION_INVALID', 'Mandate merchant authorization is invalid');
    }
  }

  async createDraftQuote(request: CreateDraftQuoteRequest): Promise<CreateDraftQuoteResult> {
    return this.createDraftQuoteAgainstContract(request);
  }

  private async createDraftQuoteAgainstContract(
    request: CreateDraftQuoteRequest,
    boundContract?: CommerceContractV0,
  ): Promise<CreateDraftQuoteResult> {
    const priorCreated = await this.priorMerchantOperationEvent(
      request.merchantId,
      request.operationKey,
      'quote_created',
    );
    if (priorCreated !== undefined) {
      if (priorCreated.quote_id === undefined) {
        throw new ApplicationServiceError(
          'IDEMPOTENCY_CONFLICT',
          'A completed create operation has no Quote id',
        );
      }
      const quote = await this.quoteForMerchant(request.merchantId, priorCreated.quote_id);
      const operationKeys = new Set([
        eventKey(request.operationKey, 'resolution_started'),
        eventKey(request.operationKey, 'quote_created'),
        eventKey(request.operationKey, 'merchant_review_requested'),
      ]);
      const events = (await this.dependencies.events.listEvents(request.merchantId))
        .filter((event) => operationKeys.has(event.idempotency_key));
      return { status: 'created', quote, events };
    }

    const priorFailed = await this.priorMerchantOperationEvent(
      request.merchantId,
      request.operationKey,
      'resolution_failed',
    );
    if (priorFailed !== undefined) {
      const reasons = Array.isArray(priorFailed.payload['reasons'])
        ? priorFailed.payload['reasons'] as readonly UnresolvableReason[]
        : [];
      const operationKeys = new Set([
        eventKey(request.operationKey, 'resolution_started'),
        eventKey(request.operationKey, 'resolution_failed'),
      ]);
      const events = (await this.dependencies.events.listEvents(request.merchantId))
        .filter((event) => operationKeys.has(event.idempotency_key));
      return { status: 'unresolvable', reasons, events };
    }

    const contract = boundContract ?? await this.verifiedContract(
      request.merchantId,
      await this.dependencies.contracts.getContract(request.merchantId, request.contractId),
    );
    const emitted: CommerceEvent[] = [];

    const started = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'resolution_started',
      'resolution_started',
      { contract_id: contract.contract_id, contract_hash: contract.contract_hash },
      request.now,
      undefined,
      request.sessionId,
    );
    emitted.push(started.event);

    const resolution = resolve(contract, request.inputs);
    if (resolution.status === 'missing_inputs') {
      return { status: 'missing_inputs', missing: resolution.missing, events: emitted };
    }
    if (resolution.status === 'unresolvable') {
      const failed = await this.append(
        request.merchantId,
        request.operationKey,
        1,
        'resolution_failed',
        'resolution_failed',
        { contract_id: contract.contract_id, reasons: resolution.reasons },
      request.now,
        undefined,
        request.sessionId,
      );
      emitted.push(failed.event);
      return { status: 'unresolvable', reasons: resolution.reasons, events: emitted };
    }

    const proposed = createQuote(resolution.result, {
      quoteId: request.quoteId,
      now: request.now,
    });
    const existing = await this.dependencies.quotes.getQuote(request.merchantId, request.quoteId);
    let quote = proposed;
    if (existing !== null) {
      const prior = await this.priorOperationEvent(
        request.merchantId,
        request.quoteId,
        request.operationKey,
        'quote_created',
      );
      const sameCreation =
        existing.merchant_id === proposed.merchant_id &&
        existing.contract_id === proposed.contract_id &&
        existing.contract_hash === proposed.contract_hash &&
        existing.created_at === proposed.created_at;
      if (prior === undefined && !sameCreation) {
        throw new ApplicationServiceError(
          'IDEMPOTENCY_CONFLICT',
          `Quote id "${request.quoteId}" is already owned by another operation`,
        );
      }
      quote = existing;
    } else {
      await this.dependencies.quotes.putQuote(request.merchantId, proposed);
    }

    const created = await this.append(
      request.merchantId,
      request.operationKey,
      2,
      'quote_created',
      'quote_created',
      {
        contract_id: quote.contract_id,
        contract_hash: quote.contract_hash,
        status: 'needs_merchant_review',
      },
      request.now,
      quote.quote_id,
      request.sessionId,
    );
    emitted.push(created.event);

    const review = await this.append(
      request.merchantId,
      request.operationKey,
      3,
      'merchant_review_requested',
      'merchant_review_requested',
      { status: 'needs_merchant_review' },
      request.now,
      quote.quote_id,
      request.sessionId,
    );
    emitted.push(review.event);

    return { status: 'created', quote, events: emitted };
  }

  async createCommerceSession(
    request: CreateCommerceSessionRequest,
  ): Promise<CreateCommerceSessionResult> {
    const stored = await this.dependencies.contracts.getExactContractVersion(
      request.merchantId,
      request.contractId,
      request.contractVersion,
      request.contractHash,
    );
    const contract = await this.verifiedContract(request.merchantId, stored);
    if (
      contract.status !== 'published' ||
      contract.contract_id !== request.contractId ||
      contract.version !== request.contractVersion ||
      contract.contract_hash !== request.contractHash
    ) {
      throw new ApplicationServiceError(
        'CONTRACT_BINDING_MISMATCH',
        'Session must bind exactly to the requested published Contract id, version, and hash',
      );
    }

    const resolving = createSession({
      sessionId: request.sessionId,
      merchantId: request.merchantId,
      contractId: contract.contract_id,
      contractVersion: contract.version,
      contractHash: contract.contract_hash,
      intentSnapshot: request.intent,
      inputSnapshot: request.inputs,
      now: request.now,
    });
    await this.dependencies.sessions.createSession(request.merchantId, resolving);

    await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'intent_received',
      'intent_received',
      { intent: resolving.intent_snapshot },
      request.now,
      undefined,
      resolving.session_id,
    );
    await this.append(
      request.merchantId,
      request.operationKey,
      1,
      'inputs_updated',
      'inputs_updated',
      { inputs: resolving.input_snapshot },
      request.now,
      undefined,
      resolving.session_id,
    );

    const quoteResult = await this.createDraftQuoteAgainstContract({
      merchantId: request.merchantId,
      contractId: request.contractId,
      inputs: resolving.input_snapshot,
      quoteId: request.quoteId,
      operationKey: request.operationKey,
      now: request.now,
      sessionId: resolving.session_id,
    }, contract);
    const completed = quoteResult.status === 'created'
      ? completeSession(resolving, {
          state: 'open',
          quoteId: quoteResult.quote.quote_id,
          now: request.now,
        })
      : completeSession(resolving, {
          state: quoteResult.status === 'missing_inputs' ? 'needs_input' : 'unresolvable',
          now: request.now,
        });
    await this.dependencies.sessions.completeSession(request.merchantId, completed);
    return { session: completed, quote_result: quoteResult };
  }

  async editDraftQuote(request: EditDraftQuoteRequest): Promise<EditDraftQuoteResult> {
    const quote = await this.quoteForMerchant(request.merchantId, request.quoteId);
    const prior = await this.priorOperationEvent(
      request.merchantId,
      request.quoteId,
      request.operationKey,
      'quote_edited',
    );
    if (prior !== undefined) {
      const diff = Array.isArray(prior.payload['diff'])
        ? prior.payload['diff'] as EditDraftQuoteResult['diff']
        : [];
      return { quote, diff, event: prior, replayed: true };
    }

    let outcome;
    try {
      outcome = applyQuoteEdits(quote, request.edits);
    } catch (error) {
      if (error instanceof QuoteMutationError && error.code === 'QUOTE_IMMUTABLE') {
        throw new ApplicationServiceError(
          'QUOTE_NOT_EDITABLE',
          `A quote with status "${quote.status}" cannot be edited`,
          { details: { status: quote.status } },
        );
      }
      throw error;
    }

    await this.dependencies.quotes.putQuote(request.merchantId, outcome.quote);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'quote_edited',
      'quote_edited',
      { diff: outcome.diff },
      request.now,
      quote.quote_id,
      request.sessionId,
    );
    return {
      quote: outcome.quote,
      diff: outcome.diff,
      event: appended.event,
      replayed: appended.replayed,
    };
  }

  async rejectQuote(request: QuoteOperationRequest): Promise<QuoteOperationResult> {
    const quote = await this.quoteForMerchant(request.merchantId, request.quoteId);
    const prior = await this.priorOperationEvent(
      request.merchantId,
      request.quoteId,
      request.operationKey,
      'quote_rejected',
    );
    if (prior !== undefined) return { quote, event: prior, replayed: true };

    if (!canTransition(quote.status, 'rejected')) {
      throw new ApplicationServiceError(
        'INVALID_QUOTE_TRANSITION',
        `Cannot move a quote from "${quote.status}" to "rejected"`,
        { details: { from: quote.status, to: 'rejected' } },
      );
    }

    const rejected = transitionToRejected(quote);
    await this.dependencies.quotes.putQuote(request.merchantId, rejected);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'quote_rejected',
      'quote_rejected',
      { from_status: quote.status, to_status: 'rejected' },
      request.now,
      quote.quote_id,
    );
    return { quote: rejected, event: appended.event, replayed: appended.replayed };
  }

  async issueQuote(request: QuoteOperationRequest): Promise<QuoteOperationResult> {
    const quote = await this.quoteForMerchant(request.merchantId, request.quoteId);
    const prior = await this.priorOperationEvent(
      request.merchantId,
      request.quoteId,
      request.operationKey,
      'quote_approved',
    );
    if (prior !== undefined) return { quote, event: prior, replayed: true };

    if (!canTransition(quote.status, 'issued')) {
      throw new ApplicationServiceError(
        'INVALID_QUOTE_TRANSITION',
        `Cannot move a quote from "${quote.status}" to "issued"`,
        { details: { from: quote.status, to: 'issued' } },
      );
    }

    await this.assertQuoteStillAuthoritative(request.merchantId, quote);

    const issued = transitionToIssued(quote);
    await this.dependencies.quotes.putQuote(request.merchantId, issued);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'quote_approved',
      'quote_approved',
      {
        from_status: quote.status,
        to_status: 'issued',
        contract_hash: quote.contract_hash,
      },
      request.now,
      quote.quote_id,
      request.sessionId,
    );
    return { quote: issued, event: appended.event, replayed: appended.replayed };
  }

  /**
   * Buyer acceptance of a merchant-issued offer.
   *
   * This is the buyer's authority, and it is deliberately narrow. Acceptance
   * never grants merchant authority it does not already have: a Quote still
   * awaiting merchant review is refused outright with MERCHANT_APPROVAL_REQUIRED
   * rather than being approved on the buyer's behalf. Only a Quote the merchant
   * has already issued can be accepted.
   *
   * No price is computed, adjusted or re-derived here. The Quote's numbers are
   * the merchant's; acceptance only records that the buyer agreed to them, and
   * only while they still stand.
   */
  async acceptQuote(request: QuoteOperationRequest): Promise<QuoteOperationResult> {
    const quote = await this.quoteForMerchant(request.merchantId, request.quoteId);
    const prior = await this.priorOperationEvent(
      request.merchantId,
      request.quoteId,
      request.operationKey,
      'quote_accepted',
    );
    if (prior !== undefined) return { quote, event: prior, replayed: true };

    if (quote.status === 'needs_merchant_review') {
      throw new ApplicationServiceError(
        'MERCHANT_APPROVAL_REQUIRED',
        'This Quote requires merchant approval before it can be accepted',
        { details: { quote_status: quote.status } },
      );
    }

    // Expiry is derived, never stored, so it must be checked against the
    // caller's instant rather than trusted from the persisted status.
    const effective = effectiveQuoteStatus(quote, request.now);
    if (effective === 'expired') {
      throw new ApplicationServiceError(
        'QUOTE_EXPIRED',
        'This Quote has expired and can no longer be accepted; re-resolution is required',
        { details: { expires_at: quote.expires_at } },
      );
    }

    if (!canTransition(quote.status, 'accepted')) {
      throw new ApplicationServiceError(
        'INVALID_QUOTE_TRANSITION',
        `Cannot move a quote from "${quote.status}" to "accepted"`,
        { details: { from: quote.status, to: 'accepted' } },
      );
    }

    await this.assertQuoteStillAuthoritative(request.merchantId, quote);

    const accepted = transitionToAccepted(quote);
    await this.dependencies.quotes.putQuote(request.merchantId, accepted);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'quote_accepted',
      'quote_accepted',
      {
        from_status: quote.status,
        to_status: 'accepted',
        contract_hash: quote.contract_hash,
        total_amount_minor: quote.total.amount_minor,
        currency: quote.currency,
      },
      request.now,
      quote.quote_id,
      request.sessionId,
    );
    return { quote: accepted, event: appended.event, replayed: appended.replayed };
  }

  async issueMandate(request: IssueMandateRequest): Promise<IssueMandateResult> {
    const mandates = this.requireMandates();
    const authority = this.requireMandateAuthority();
    if (!Number.isSafeInteger(request.ttlSeconds) || request.ttlSeconds < 1) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'ttlSeconds must be a positive integer');
    }

    const { session, quote } = await this.canonicalMandateBindings(
      request.merchantId,
      request.sessionId,
      request.now,
    );
    let issuedQuote = quote;
    const events: CommerceEvent[] = [];
    if (quote.status === 'needs_merchant_review') {
      const result = await this.issueQuote({
        merchantId: request.merchantId,
        quoteId: quote.quote_id,
        operationKey: request.operationKey,
        now: request.now,
        sessionId: session.session_id,
      });
      issuedQuote = result.quote;
      events.push(result.event);
    }
    // 'accepted' is the buyer-authorized path: the Quote was issued by the
    // merchant and then accepted, so it carries strictly more authority than a
    // merely issued one. The needs_merchant_review auto-issue above is the
    // legacy administrator path and is deliberately left untouched.
    if (issuedQuote.status !== 'issued' && issuedQuote.status !== 'accepted') {
      throw new ApplicationServiceError(
        'MANDATE_BINDING_MISMATCH',
        `Mandates require an issued or accepted Quote; received ${issuedQuote.status}`,
      );
    }

    const quoteExpiry = Date.parse(issuedQuote.expires_at);
    const requestedExpiry = request.now + request.ttlSeconds * 1_000;
    const expiresAtMs = Math.min(requestedExpiry, quoteExpiry);
    if (expiresAtMs <= request.now) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate expiry must be in the future');
    }
    const body = createMandateBody({
      mandateId: request.mandateId,
      sessionId: session.session_id,
      merchantId: request.merchantId,
      contractId: session.contract_id,
      contractVersion: session.contract_version,
      contractHash: session.contract_hash,
      quoteId: issuedQuote.quote_id,
      total: issuedQuote.total,
      issuedAt: new Date(request.now).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
    const bodyDigest = await digestMandateBody(body, authority.hasher);
    const merchantAuthorization = await authority.authorization.signCoreMandate(body, bodyDigest);
    const mandate = createMandateRecord({ body, bodyDigest, merchantAuthorization });
    const prior = await mandates.getMandate(request.merchantId, request.mandateId);
    if (prior !== null) {
      const sameRequest =
        prior.body_digest === mandate.body_digest &&
        prior.merchant_authorization === mandate.merchant_authorization &&
        JSON.stringify(prior.body) === JSON.stringify(mandate.body);
      if (!sameRequest) {
        throw new ApplicationServiceError(
          'IDEMPOTENCY_CONFLICT',
          `Mandate id "${request.mandateId}" is already bound to another semantic request`,
        );
      }
      return { mandate: prior, events: [] };
    }

    const activeById = new Map<string, MandateRecord>();
    for (const active of [
      await mandates.getActiveMandateForSession(request.merchantId, session.session_id),
      await mandates.getActiveMandateForQuote(request.merchantId, issuedQuote.quote_id),
    ]) {
      if (active !== null) activeById.set(active.body.mandate_id, active);
    }
    for (const active of activeById.values()) {
      const effective = await this.expireIfReached(request.merchantId, request.operationKey, 10 + events.length, active, request.now);
      if (effective.mandate.status === 'active') {
        throw new ApplicationServiceError(
          'MANDATE_ACTIVE_CONFLICT',
          'An active Mandate already exists for this Session or Quote',
        );
      }
    }
    await mandates.putMandate(request.merchantId, mandate);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      20,
      'mandate_issued',
      'mandate_issued',
      { body_digest: mandate.body_digest, status: 'active' },
      request.now,
      mandate.body.quote_id,
      mandate.body.session_id,
      mandate.body.mandate_id,
    );
    events.push(appended.event);
    return { mandate, events };
  }

  async validateMandate(request: ValidateMandateRequest): Promise<ValidateMandateResult> {
    const mandates = this.requireMandates();
    const authority = this.requireMandateAuthority();
    const mandate = await mandates.getMandate(request.merchantId, request.mandateId);
    if (mandate === null) return { valid: false, reason: 'not_found' };
    if (mandate.body.session_id !== request.sessionId || mandate.body.merchant_id !== request.merchantId) {
      return { valid: false, reason: 'binding_mismatch', mandate };
    }
    try {
      const { session, quote, contract } = await this.canonicalMandateBindings(
        request.merchantId,
        request.sessionId,
        request.now,
        { enforceQuoteExpiry: false },
      );
      if (
        mandate.body.session_id !== session.session_id ||
        mandate.body.quote_id !== quote.quote_id ||
        mandate.body.contract_id !== contract.contract_id ||
        mandate.body.contract_version !== contract.version ||
        mandate.body.contract_hash !== contract.contract_hash ||
        mandate.body.total.amount_minor !== quote.total.amount_minor ||
        mandate.body.total.currency !== quote.total.currency
      ) {
        return { valid: false, reason: 'binding_mismatch', mandate };
      }
      const digest = await digestMandateBody(mandate.body, authority.hasher);
      if (digest !== mandate.body_digest) return { valid: false, reason: 'body_digest_mismatch', mandate };
      const ok = await authority.authorization.verifyCoreMandate(
        mandate.body,
        mandate.body_digest,
        mandate.merchant_authorization,
      );
      if (!ok) return { valid: false, reason: 'authorization_invalid', mandate };
      const expired = await this.expireIfReached(
        request.merchantId,
        `validate:${request.mandateId}`,
        0,
        mandate,
        request.now,
      );
      if (expired.mandate.status !== 'active') {
        return { valid: false, reason: expired.mandate.status, mandate: expired.mandate };
      }
      return { valid: true, mandate: expired.mandate };
    } catch {
      return { valid: false, reason: 'binding_mismatch', mandate };
    }
  }

  async revokeMandate(request: MandateOperationRequest): Promise<MandateLifecycleResult> {
    const mandates = this.requireMandates();
    const mandate = await mandates.getMandate(request.merchantId, request.mandateId);
    if (mandate === null) {
      throw new ApplicationServiceError('MANDATE_NOT_FOUND', 'Mandate was not found');
    }
    if (mandate.body.session_id !== request.sessionId || mandate.body.merchant_id !== request.merchantId) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate is outside the requested Session');
    }
    const prior = await this.priorMandateOperationEvent(
      request.merchantId,
      request.operationKey,
      'mandate_revoked',
      mandate,
    );
    if (prior !== undefined) return { mandate, event: prior, replayed: true };
    const priorExpired = await this.priorMandateOperationEvent(
      request.merchantId,
      request.operationKey,
      'mandate_expired',
      mandate,
    );
    if (priorExpired !== undefined) return { mandate, event: priorExpired, replayed: true };
    if (mandate.status !== 'active') {
      throw new ApplicationServiceError('MANDATE_NOT_ACTIVE', `Mandate is ${mandate.status}`);
    }
    const effective = await this.expireIfReached(
      request.merchantId,
      request.operationKey,
      0,
      mandate,
      request.now,
    );
    if (effective.event !== undefined) {
      return { mandate: effective.mandate, event: effective.event, replayed: effective.replayed };
    }
    const revoked = transitionMandateToRevoked(mandate, new Date(request.now).toISOString());
    await mandates.transitionMandate(request.merchantId, revoked);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'mandate_revoked',
      'mandate_revoked',
      { status: 'revoked' },
      request.now,
      revoked.body.quote_id,
      revoked.body.session_id,
      revoked.body.mandate_id,
    );
    return { mandate: revoked, event: appended.event, replayed: appended.replayed };
  }

  async consumeMandate(request: ConsumeMandateRequest): Promise<MandateLifecycleResult> {
    const mandates = this.requireMandates();
    const mandate = await mandates.getMandate(request.merchantId, request.mandateId);
    if (mandate === null) {
      throw new ApplicationServiceError('MANDATE_NOT_FOUND', 'Mandate was not found');
    }
    if (mandate.body.session_id !== request.sessionId || mandate.body.merchant_id !== request.merchantId) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate is outside the requested Session');
    }
    const prior = await this.priorMandateOperationEvent(
      request.merchantId,
      request.operationKey,
      'mandate_consumed',
      mandate,
    );
    if (prior !== undefined) return { mandate, event: prior, replayed: true };
    const priorExpired = await this.priorMandateOperationEvent(
      request.merchantId,
      request.operationKey,
      'mandate_expired',
      mandate,
    );
    if (priorExpired !== undefined) return { mandate, event: priorExpired, replayed: true };
    if (mandate.status !== 'active') {
      throw new ApplicationServiceError('MANDATE_NOT_ACTIVE', `Mandate is ${mandate.status}`);
    }
    const effective = await this.expireIfReached(
      request.merchantId,
      request.operationKey,
      0,
      mandate,
      request.now,
    );
    if (effective.event !== undefined) {
      return { mandate: effective.mandate, event: effective.event, replayed: effective.replayed };
    }
    // Eligibility (Mandate/Quote active-and-unexpired) is proven using `now`,
    // which callers may set to an earlier instant than the actual consumption
    // decision — see ConsumeMandateRequest. `finalizedAt` is the real instant
    // consumption happened and is the only thing stamped as durable history.
    await this.assertMandateReadyForConsumption(
      request.merchantId,
      request.sessionId,
      effective.mandate,
      request.now,
    );
    const finalizedAt = request.finalizedAt ?? request.now;
    const consumed = transitionMandateToConsumed(effective.mandate, new Date(finalizedAt).toISOString());
    await mandates.transitionMandate(request.merchantId, consumed);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'mandate_consumed',
      'mandate_consumed',
      { status: 'consumed' },
      finalizedAt,
      consumed.body.quote_id,
      consumed.body.session_id,
      consumed.body.mandate_id,
    );
    return { mandate: consumed, event: appended.event, replayed: appended.replayed };
  }

  /**
   * Reserve a durable execution attempt against a validated active Mandate.
   *
   * The attempt is persisted here, BEFORE any adapter is called, and its
   * `execution_attempt_id` is the provider idempotency key. Callers must commit
   * this reservation before dispatching.
   */
  async reserveExecution(request: ReserveExecutionRequest): Promise<ReserveExecutionResult> {
    const executions = this.requireExecutions();
    const mandates = this.requireMandates();

    const prior = await this.priorMerchantOperationEvent(
      request.merchantId,
      request.operationKey,
      'execution_requested',
    );
    if (prior !== undefined) {
      const stored = await executions.getExecution(request.merchantId, request.executionAttemptId);
      if (
        stored === null ||
        prior.mandate_id !== request.mandateId ||
        prior.session_id !== request.sessionId ||
        stored.mandate_id !== request.mandateId
      ) {
        throw new ApplicationServiceError(
          'IDEMPOTENCY_CONFLICT',
          `Operation key "${request.operationKey}" is already bound to another execution attempt`,
        );
      }
      return { execution: stored, events: [prior], replayed: true };
    }

    const mandate = await mandates.getMandate(request.merchantId, request.mandateId);
    if (mandate === null) {
      throw new ApplicationServiceError('MANDATE_NOT_FOUND', 'Mandate was not found');
    }
    if (mandate.body.session_id !== request.sessionId || mandate.body.merchant_id !== request.merchantId) {
      throw new ApplicationServiceError('MANDATE_BINDING_MISMATCH', 'Mandate is outside the requested Session');
    }
    if (mandate.status !== 'active') {
      throw new ApplicationServiceError('MANDATE_NOT_ACTIVE', `Mandate is ${mandate.status}`);
    }
    // Expiry is checked without persisting the transition: this path throws on
    // failure, which would roll the transition back anyway. Lazy expiry is
    // persisted by validate/consume/revoke as before.
    if (request.now >= Date.parse(mandate.body.expires_at)) {
      throw new ApplicationServiceError('MANDATE_NOT_ACTIVE', 'Mandate has reached its expiry');
    }

    // Full revalidation of signature, digest and every binding, immediately
    // before the attempt becomes eligible for dispatch.
    await this.assertMandateReadyForConsumption(
      request.merchantId,
      request.sessionId,
      mandate,
      request.now,
    );

    const open = await executions.getOpenExecutionForMandate(request.merchantId, request.mandateId);
    if (open !== null) {
      throw new ApplicationServiceError(
        'EXECUTION_OPEN_CONFLICT',
        open.state === 'in_doubt'
          ? 'An execution attempt for this Mandate is in doubt and must be reconciled before another attempt'
          : 'An execution attempt for this Mandate is already in flight',
        {
          details: {
            execution_attempt_id: open.execution_attempt_id,
            state: open.state,
          },
        },
      );
    }

    const attempt = reserveExecutionAttempt({
      executionAttemptId: request.executionAttemptId,
      merchantId: request.merchantId,
      sessionId: mandate.body.session_id,
      quoteId: mandate.body.quote_id,
      mandateId: mandate.body.mandate_id,
      contractId: mandate.body.contract_id,
      contractVersion: mandate.body.contract_version,
      contractHash: mandate.body.contract_hash,
      adapterId: request.adapterId,
      total: mandate.body.total,
      now: request.now,
    });
    await executions.putExecution(request.merchantId, attempt);
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'execution_requested',
      'execution_requested',
      {
        execution_attempt_id: attempt.execution_attempt_id,
        adapter_id: attempt.adapter_id,
      },
      request.now,
      attempt.quote_id,
      attempt.session_id,
      attempt.mandate_id,
    );
    return { execution: attempt, events: [appended.event], replayed: appended.replayed };
  }

  /** Apply the single dispatch outcome to a reserved (pending) attempt. */
  async finalizeExecution(request: FinalizeExecutionRequest): Promise<ExecutionOutcomeResult> {
    return this.applyExecutionOutcome(request, 'finalize');
  }

  /**
   * Apply a reconciliation outcome to an in_doubt attempt. Reconciliation is a
   * provider QUERY keyed by the same `execution_attempt_id`; it never dispatches.
   */
  async reconcileExecution(request: ReconcileExecutionRequest): Promise<ExecutionOutcomeResult> {
    return this.applyExecutionOutcome(request, 'reconcile');
  }

  private async applyExecutionOutcome(
    request: FinalizeExecutionRequest,
    mode: 'finalize' | 'reconcile',
  ): Promise<ExecutionOutcomeResult> {
    const executions = this.requireExecutions();
    const stored = await executions.getExecution(request.merchantId, request.executionAttemptId);
    if (stored === null) {
      throw new ApplicationServiceError('EXECUTION_NOT_FOUND', 'Execution attempt was not found');
    }
    if (
      stored.merchant_id !== request.merchantId ||
      stored.session_id !== request.sessionId ||
      stored.mandate_id !== request.mandateId
    ) {
      throw new ApplicationServiceError(
        'EXECUTION_BINDING_MISMATCH',
        'Execution attempt is outside the requested Session and Mandate',
      );
    }
    // A terminal attempt is the durable answer; replaying never re-dispatches.
    if (isTerminalExecutionState(stored.state)) {
      return { execution: stored, events: [], replayed: true };
    }
    if (mode === 'finalize' && stored.state !== 'pending') {
      throw new ApplicationServiceError(
        'EXECUTION_NOT_PENDING',
        `Only a pending attempt can be finalized; this attempt is ${stored.state} and must be reconciled`,
      );
    }
    if (mode === 'reconcile' && stored.state !== 'in_doubt') {
      throw new ApplicationServiceError(
        'EXECUTION_NOT_IN_DOUBT',
        `Only an in_doubt attempt can be reconciled; this attempt is ${stored.state}`,
      );
    }

    const outcome = request.outcome;
    const next: ExecutionAttempt = outcome.status === 'succeeded'
      ? succeedExecutionAttempt(stored, {
          providerReference: outcome.provider_reference,
          now: request.now,
        })
      : outcome.status === 'failed'
        ? failExecutionAttempt(stored, {
            failureCode: outcome.failure_code,
            failureReason: outcome.failure_reason,
            now: request.now,
          })
        : doubtExecutionAttempt(stored, {
            failureCode: outcome.failure_code,
            failureReason: outcome.failure_reason,
            now: request.now,
          });
    await executions.transitionExecution(request.merchantId, next);

    const events: CommerceEvent[] = [];
    let consumedMandate: MandateRecord | undefined;
    if (next.state === 'succeeded') {
      // Eligibility is proven as of the RESERVATION instant (next.created_at),
      // not real time: reserveExecution already validated this exact Mandate as
      // active and unexpired at that moment, and this specific attempt carries
      // that authorization forward. Without this, a dispatch slower than the
      // Mandate's TTL would let lazy expiry race the finalize step and
      // incorrectly refuse to consume a Mandate whose money already moved
      // downstream — the Mandate stays active, merely locked by the open
      // attempt, until this finalize call durably resolves it.
      //
      // `finalizedAt` is the actual wall-clock instant that resolution
      // happened and is what gets stamped as consumed_at and the
      // mandate_consumed Event time.
      const consumed = await this.consumeMandate({
        merchantId: request.merchantId,
        sessionId: request.sessionId,
        mandateId: request.mandateId,
        operationKey: `${request.operationKey}:consume`,
        now: Date.parse(next.created_at),
        finalizedAt: request.now,
      });
      if (consumed.mandate.status !== 'consumed') {
        throw new ApplicationServiceError(
          'MANDATE_NOT_ACTIVE',
          `A succeeded execution could not consume its Mandate; Mandate is ${consumed.mandate.status}`,
        );
      }
      consumedMandate = consumed.mandate;
      events.push(consumed.event);
    }

    const type = mode === 'reconcile' && next.state !== 'in_doubt'
      ? 'execution_recovered'
      : next.state === 'succeeded'
        ? 'execution_succeeded'
        : next.state === 'failed'
          ? 'execution_failed'
          : 'execution_in_doubt';
    const appended = await this.append(
      request.merchantId,
      request.operationKey,
      1,
      type,
      type,
      {
        execution_attempt_id: next.execution_attempt_id,
        adapter_id: next.adapter_id,
        state: next.state,
        reconcile_count: next.reconcile_count,
        ...(next.provider_reference === undefined
          ? {}
          : { provider_reference: next.provider_reference }),
        ...(next.failure_code === undefined ? {} : { failure_code: next.failure_code }),
        ...(next.failure_reason === undefined ? {} : { failure_reason: next.failure_reason }),
        ...(type === 'execution_recovered' ? { resolved_state: next.state } : {}),
      },
      request.now,
      next.quote_id,
      next.session_id,
      next.mandate_id,
    );
    events.push(appended.event);
    return {
      execution: next,
      ...(consumedMandate === undefined ? {} : { mandate: consumedMandate }),
      events,
      replayed: appended.replayed,
    };
  }
}
