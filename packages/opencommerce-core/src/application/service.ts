import { loadContract } from '../contract/validate.ts';
import { evaluatePublication } from '../contract/publication.ts';
import type { CommerceContractV0 } from '../contract/types.ts';
import { createEvent, type CreateEventOptions } from '../events/factory.ts';
import type { CommerceEvent, EventPayload, EventType } from '../events/types.ts';
import { sumMoney } from '../money/amount.ts';
import { applyQuoteEdits } from '../quote/edit.ts';
import { QuoteMutationError } from '../quote/errors.ts';
import { createQuote } from '../quote/factory.ts';
import {
  canTransition,
  issueQuote as transitionToIssued,
  rejectQuote as transitionToRejected,
} from '../quote/lifecycle.ts';
import type { Quote } from '../quote/types.ts';
import { resolve } from '../resolver/resolve.ts';
import type { UnresolvableReason } from '../resolver/types.ts';
import { ApplicationServiceError } from './errors.ts';
import type {
  CreateDraftQuoteRequest,
  CreateDraftQuoteResult,
  EditDraftQuoteRequest,
  EditDraftQuoteResult,
  OpenCommerceServiceDependencies,
  QuoteOperationRequest,
  QuoteOperationResult,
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

  async createDraftQuote(request: CreateDraftQuoteRequest): Promise<CreateDraftQuoteResult> {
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

    const stored = await this.dependencies.contracts.getContract(request.merchantId, request.contractId);
    const contract = await this.verifiedContract(request.merchantId, stored);
    const emitted: CommerceEvent[] = [];

    const started = await this.append(
      request.merchantId,
      request.operationKey,
      0,
      'resolution_started',
      'resolution_started',
      { contract_id: contract.contract_id, contract_hash: contract.contract_hash },
      request.now,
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
    );
    emitted.push(review.event);

    return { status: 'created', quote, events: emitted };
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

    const storedCurrent = await this.dependencies.contracts.getPublishedContract(request.merchantId);
    if (storedCurrent === null) {
      throw new ApplicationServiceError(
        'CONTRACT_NOT_PUBLISHED',
        'The merchant has no current published Commerce Contract',
      );
    }
    const current = await this.verifiedContract(request.merchantId, storedCurrent);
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
    );
    return { quote: issued, event: appended.event, replayed: appended.replayed };
  }
}
