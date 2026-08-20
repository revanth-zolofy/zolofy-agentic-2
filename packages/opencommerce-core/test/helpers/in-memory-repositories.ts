/**
 * TEST-ONLY repository implementations.
 *
 * These exist to prove the port semantics (tenant scoping, idempotent
 * append, immutability on write). They are not part of core and must never
 * be imported from src/.
 */

import type { CommerceEvent } from '../../src/events/types.ts';
import {
  assertValidExecutionAttempt,
  isOpenExecutionState,
  isTerminalExecutionState,
  type ExecutionAttempt,
} from '../../src/execution/index.ts';
import { assertValidMandateRecord, type MandateRecord } from '../../src/mandate/index.ts';
import type { AppendResult } from '../../src/ports/event-repository.ts';
import type { EventRepository } from '../../src/ports/event-repository.ts';
import type {
  ExecutionAdapter,
  ExecutionAdapterOutcome,
  ExecutionAdapterRequest,
} from '../../src/ports/execution-adapter.ts';
import type { ExecutionRepository } from '../../src/ports/execution-repository.ts';
import type { MandateRepository, MandateSummary } from '../../src/ports/mandate-repository.ts';
import type { QuoteRepository, QuoteSummary } from '../../src/ports/quote-repository.ts';
import type { SessionRepository } from '../../src/ports/session-repository.ts';
import { canTransition } from '../../src/quote/lifecycle.ts';
import { type Quote } from '../../src/quote/types.ts';
import { assertValidSession, type CommerceSession } from '../../src/session/index.ts';

export class InMemoryEventRepository implements EventRepository {
  /** merchantId -> events, in append order. */
  private readonly byMerchant = new Map<string, CommerceEvent[]>();
  /** merchantId -> idempotencyKey -> event. */
  private readonly byKey = new Map<string, Map<string, CommerceEvent>>();

  async appendEvent(
    merchantId: string,
    event: CommerceEvent,
    idempotencyKey: string,
  ): Promise<AppendResult> {
    if (typeof merchantId !== 'string' || merchantId.length === 0) {
      throw new Error('merchantId is required');
    }
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
      throw new Error('idempotencyKey is required');
    }
    if (event.merchant_id !== merchantId) {
      throw new Error('Event does not belong to this merchant');
    }

    const keys = this.byKey.get(merchantId) ?? new Map<string, CommerceEvent>();
    const existing = keys.get(idempotencyKey);
    if (existing !== undefined) return { appended: false, event: existing };

    const events = this.byMerchant.get(merchantId) ?? [];
    events.push(event);
    this.byMerchant.set(merchantId, events);
    keys.set(idempotencyKey, event);
    this.byKey.set(merchantId, keys);
    return { appended: true, event };
  }

  async listEvents(merchantId: string, quoteId?: string): Promise<readonly CommerceEvent[]> {
    const events = this.byMerchant.get(merchantId) ?? [];
    return quoteId === undefined ? [...events] : events.filter((e) => e.quote_id === quoteId);
  }

  async listSessionEvents(merchantId: string, sessionId: string): Promise<readonly CommerceEvent[]> {
    const events = this.byMerchant.get(merchantId) ?? [];
    return events.filter((e) => e.session_id === sessionId);
  }
}

export class InMemoryQuoteRepository implements QuoteRepository {
  private readonly byMerchant = new Map<string, Map<string, Quote>>();

  async getQuote(merchantId: string, quoteId: string): Promise<Quote | null> {
    return this.byMerchant.get(merchantId)?.get(quoteId) ?? null;
  }

  async listQuotes(merchantId: string): Promise<readonly QuoteSummary[]> {
    const quotes = [...(this.byMerchant.get(merchantId)?.values() ?? [])];
    return quotes.map((quote) => ({
      quote_id: quote.quote_id,
      merchant_id: quote.merchant_id,
      contract_hash: quote.contract_hash,
      status: quote.status,
      created_at: quote.created_at,
      expires_at: quote.expires_at,
    }));
  }

  async putQuote(merchantId: string, quote: Quote): Promise<void> {
    if (quote.merchant_id !== merchantId) {
      throw new Error('Quote does not belong to this merchant');
    }
    const quotes = this.byMerchant.get(merchantId) ?? new Map<string, Quote>();
    const stored = quotes.get(quote.quote_id);
    if (stored !== undefined) {
      // Mirrors the durable store exactly: accepted/rejected are terminal, and
      // an issued Quote permits a status-only transition and nothing else, so
      // its commercial content can never move after the merchant granted
      // authority over it.
      if (stored.status === 'accepted' || stored.status === 'rejected') {
        throw new Error(`Stored quote ${quote.quote_id} is terminal (${stored.status})`);
      }
      if (stored.status === 'issued') {
        const contentChanged =
          JSON.stringify({ ...stored, status: null }) !== JSON.stringify({ ...quote, status: null });
        if (!canTransition(stored.status, quote.status) || contentChanged) {
          throw new Error(
            `Stored quote ${quote.quote_id} is issued: only a status-only accepted/rejected transition is allowed`,
          );
        }
      }
    }
    quotes.set(quote.quote_id, quote);
    this.byMerchant.set(merchantId, quotes);
  }
}

export class InMemorySessionRepository implements SessionRepository {
  private readonly byMerchant = new Map<string, Map<string, CommerceSession>>();

  async getSession(merchantId: string, sessionId: string): Promise<CommerceSession | null> {
    return this.byMerchant.get(merchantId)?.get(sessionId) ?? null;
  }

  async createSession(merchantId: string, session: CommerceSession): Promise<void> {
    const candidate = assertValidSession(session);
    if (candidate.merchant_id !== merchantId) throw new Error('Session does not belong to this merchant');
    if (candidate.state !== 'resolving') throw new Error('Session must start resolving');
    const sessions = this.byMerchant.get(merchantId) ?? new Map<string, CommerceSession>();
    if (sessions.has(candidate.session_id)) throw new Error('Session already exists');
    sessions.set(candidate.session_id, candidate);
    this.byMerchant.set(merchantId, sessions);
  }

  async completeSession(merchantId: string, session: CommerceSession): Promise<void> {
    const candidate = assertValidSession(session);
    if (candidate.merchant_id !== merchantId) throw new Error('Session does not belong to this merchant');
    const sessions = this.byMerchant.get(merchantId) ?? new Map<string, CommerceSession>();
    const previous = sessions.get(candidate.session_id);
    if (previous === undefined) throw new Error('Session does not exist');
    if (previous.state !== 'resolving' || candidate.state === 'resolving') {
      throw new Error('Invalid Session transition');
    }
    for (const key of [
      'merchant_id',
      'contract_id',
      'contract_version',
      'contract_hash',
      'intent_snapshot',
      'created_at',
    ] as const) {
      if (previous[key] !== candidate[key]) throw new Error('Session immutable field changed');
    }
    sessions.set(candidate.session_id, candidate);
  }
}

function mandateSummary(mandate: MandateRecord): MandateSummary {
  return {
    mandate_id: mandate.body.mandate_id,
    session_id: mandate.body.session_id,
    merchant_id: mandate.body.merchant_id,
    quote_id: mandate.body.quote_id,
    status: mandate.status,
    expires_at: mandate.body.expires_at,
    updated_at: mandate.updated_at,
  };
}

export class InMemoryMandateRepository implements MandateRepository {
  private readonly byMerchant = new Map<string, Map<string, MandateRecord>>();

  async getMandate(merchantId: string, mandateId: string): Promise<MandateRecord | null> {
    return this.byMerchant.get(merchantId)?.get(mandateId) ?? null;
  }

  async listMandates(merchantId: string): Promise<readonly MandateSummary[]> {
    return [...(this.byMerchant.get(merchantId)?.values() ?? [])].map(mandateSummary);
  }

  async getActiveMandateForSession(merchantId: string, sessionId: string): Promise<MandateRecord | null> {
    return [...(this.byMerchant.get(merchantId)?.values() ?? [])]
      .find((mandate) => mandate.status === 'active' && mandate.body.session_id === sessionId) ?? null;
  }

  async getActiveMandateForQuote(merchantId: string, quoteId: string): Promise<MandateRecord | null> {
    return [...(this.byMerchant.get(merchantId)?.values() ?? [])]
      .find((mandate) => mandate.status === 'active' && mandate.body.quote_id === quoteId) ?? null;
  }

  async putMandate(merchantId: string, mandate: MandateRecord): Promise<void> {
    const candidate = assertValidMandateRecord(mandate);
    if (candidate.body.merchant_id !== merchantId) throw new Error('Mandate does not belong to this merchant');
    const mandates = this.byMerchant.get(merchantId) ?? new Map<string, MandateRecord>();
    const stored = mandates.get(candidate.body.mandate_id);
    if (stored !== undefined && stored.status !== candidate.status) {
      throw new Error('Use transitionMandate for lifecycle changes');
    }
    if (candidate.status === 'active') {
      for (const active of mandates.values()) {
        if (
          active.status === 'active' &&
          active.body.mandate_id !== candidate.body.mandate_id &&
          (active.body.session_id === candidate.body.session_id || active.body.quote_id === candidate.body.quote_id)
        ) {
          throw new Error('Active Mandate conflict');
        }
      }
    }
    mandates.set(candidate.body.mandate_id, candidate);
    this.byMerchant.set(merchantId, mandates);
  }

  async transitionMandate(merchantId: string, mandate: MandateRecord): Promise<void> {
    const candidate = assertValidMandateRecord(mandate);
    const mandates = this.byMerchant.get(merchantId);
    if (mandates === undefined) throw new Error('Mandate does not exist');
    const stored = mandates?.get(candidate.body.mandate_id);
    if (stored === undefined) throw new Error('Mandate does not exist');
    if (stored.status !== 'active' || candidate.status === 'active') {
      throw new Error('Invalid Mandate transition');
    }
    if (JSON.stringify(stored.body) !== JSON.stringify(candidate.body)) {
      throw new Error('Mandate body changed');
    }
    mandates.set(candidate.body.mandate_id, candidate);
  }
}

export class InMemoryExecutionRepository implements ExecutionRepository {
  private readonly byMerchant = new Map<string, Map<string, ExecutionAttempt>>();

  async getExecution(merchantId: string, executionAttemptId: string): Promise<ExecutionAttempt | null> {
    return this.byMerchant.get(merchantId)?.get(executionAttemptId) ?? null;
  }

  async listSessionExecutions(merchantId: string, sessionId: string): Promise<readonly ExecutionAttempt[]> {
    return [...(this.byMerchant.get(merchantId)?.values() ?? [])]
      .filter((attempt) => attempt.session_id === sessionId);
  }

  async getOpenExecutionForMandate(merchantId: string, mandateId: string): Promise<ExecutionAttempt | null> {
    return [...(this.byMerchant.get(merchantId)?.values() ?? [])]
      .find((attempt) => attempt.mandate_id === mandateId && isOpenExecutionState(attempt.state)) ?? null;
  }

  async putExecution(merchantId: string, attempt: ExecutionAttempt): Promise<void> {
    const candidate = assertValidExecutionAttempt(attempt);
    if (candidate.merchant_id !== merchantId) throw new Error('ExecutionAttempt does not belong to this merchant');
    if (candidate.state !== 'pending') throw new Error('ExecutionAttempt must be inserted pending');
    const attempts = this.byMerchant.get(merchantId) ?? new Map<string, ExecutionAttempt>();
    if (attempts.has(candidate.execution_attempt_id)) throw new Error('ExecutionAttempt already exists');
    for (const existing of attempts.values()) {
      if (existing.mandate_id === candidate.mandate_id && isOpenExecutionState(existing.state)) {
        throw new Error('Open ExecutionAttempt conflict');
      }
    }
    attempts.set(candidate.execution_attempt_id, candidate);
    this.byMerchant.set(merchantId, attempts);
  }

  async transitionExecution(merchantId: string, attempt: ExecutionAttempt): Promise<void> {
    const candidate = assertValidExecutionAttempt(attempt);
    const attempts = this.byMerchant.get(merchantId);
    const stored = attempts?.get(candidate.execution_attempt_id);
    if (attempts === undefined || stored === undefined) throw new Error('ExecutionAttempt does not exist');
    if (isTerminalExecutionState(stored.state)) throw new Error('ExecutionAttempt is terminal');
    for (const key of [
      'merchant_id',
      'session_id',
      'quote_id',
      'mandate_id',
      'contract_id',
      'contract_version',
      'contract_hash',
      'adapter_id',
      'created_at',
    ] as const) {
      if (stored[key] !== candidate[key]) throw new Error('ExecutionAttempt immutable field changed');
    }
    attempts.set(candidate.execution_attempt_id, candidate);
  }
}

export type ScriptedOutcome = ExecutionAdapterOutcome | 'throw';

/**
 * TEST-ONLY adapter. Idempotent per execution_attempt_id: the first outcome
 * decided for an id is remembered and replayed, exactly as a real adapter
 * honouring the provider idempotency key must behave.
 */
export class ScriptedExecutionAdapter implements ExecutionAdapter {
  readonly adapterId: string;
  executeCalls = 0;
  reconcileCalls = 0;
  readonly seenExecuteIds: string[] = [];
  private readonly decided = new Map<string, ExecutionAdapterOutcome>();
  private executeOutcome: ScriptedOutcome;
  private reconcileOutcome: ScriptedOutcome | undefined;

  constructor(
    executeOutcome: ScriptedOutcome = { status: 'succeeded', provider_reference: 'provider:ok' },
    reconcileOutcome: ScriptedOutcome | undefined = undefined,
    adapterId = 'scripted',
  ) {
    this.executeOutcome = executeOutcome;
    this.reconcileOutcome = reconcileOutcome;
    this.adapterId = adapterId;
  }

  setExecuteOutcome(outcome: ScriptedOutcome): void {
    this.executeOutcome = outcome;
  }

  setReconcileOutcome(outcome: ScriptedOutcome): void {
    this.reconcileOutcome = outcome;
  }

  async execute(request: ExecutionAdapterRequest): Promise<ExecutionAdapterOutcome> {
    this.executeCalls += 1;
    this.seenExecuteIds.push(request.execution_attempt_id);
    const remembered = this.decided.get(request.execution_attempt_id);
    if (remembered !== undefined) return remembered;
    if (this.executeOutcome === 'throw') throw new Error('scripted adapter transport failure');
    this.decided.set(request.execution_attempt_id, this.executeOutcome);
    return this.executeOutcome;
  }

  async reconcile(request: ExecutionAdapterRequest): Promise<ExecutionAdapterOutcome> {
    this.reconcileCalls += 1;
    const outcome = this.reconcileOutcome ?? this.decided.get(request.execution_attempt_id);
    if (outcome === undefined) {
      return { status: 'in_doubt', failure_code: 'unknown', failure_reason: 'Provider has no record yet' };
    }
    if (outcome === 'throw') throw new Error('scripted adapter transport failure');
    return outcome;
  }
}
