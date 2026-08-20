import type { CommerceEvent, EventType } from '../events/types.ts';
import type { Hasher } from '../ports/hasher.ts';
import type { ContractRepository } from '../ports/contract-repository.ts';
import type { EventRepository } from '../ports/event-repository.ts';
import type { MandateAuthorizationVerifier } from '../ports/mandate-authorization.ts';
import type { MandateRepository } from '../ports/mandate-repository.ts';
import type { QuoteRepository } from '../ports/quote-repository.ts';
import type { SessionRepository } from '../ports/session-repository.ts';
import type { ExecutionRepository } from '../ports/execution-repository.ts';
import type { ExecutionAdapterOutcome } from '../ports/execution-adapter.ts';
import type { ExecutionAttempt } from '../execution/types.ts';
import type { MandateRecord } from '../mandate/types.ts';
import type { Quote, QuoteDiffEntry, QuoteEdit } from '../quote/types.ts';
import type { CommerceSession } from '../session/types.ts';
import type { InputDefinition } from '../contract/types.ts';
import type { RawInputs, UnresolvableReason } from '../resolver/types.ts';

/** Must be deterministic for a given operation key, ordinal and event type. */
export type EventIdFactory = (
  operationKey: string,
  ordinal: number,
  type: EventType,
) => string;

export type OpenCommerceServiceDependencies = {
  readonly contracts: ContractRepository;
  readonly quotes: QuoteRepository;
  readonly sessions: SessionRepository;
  readonly mandates?: MandateRepository;
  readonly executions?: ExecutionRepository;
  readonly events: EventRepository;
  readonly eventId: EventIdFactory;
  readonly hasher?: Hasher;
  readonly mandateAuthorization?: MandateAuthorizationVerifier;
};

export type MutationContext = {
  readonly merchantId: string;
  readonly operationKey: string;
  /** Milliseconds since the Unix epoch. */
  readonly now: number;
};

export type CreateDraftQuoteRequest = MutationContext & {
  readonly contractId: string;
  readonly inputs: RawInputs;
  readonly quoteId: string;
  readonly sessionId?: string;
};

export type CreateDraftQuoteResult =
  | {
      readonly status: 'missing_inputs';
      readonly missing: readonly InputDefinition[];
      readonly events: readonly CommerceEvent[];
    }
  | {
      readonly status: 'unresolvable';
      readonly reasons: readonly UnresolvableReason[];
      readonly events: readonly CommerceEvent[];
    }
  | {
      readonly status: 'created';
      readonly quote: Quote;
      readonly events: readonly CommerceEvent[];
    };

export type CreateCommerceSessionRequest = MutationContext & {
  readonly sessionId: string;
  readonly quoteId: string;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly contractHash: string;
  readonly intent: string;
  readonly inputs: RawInputs;
};

export type CreateCommerceSessionResult = {
  readonly session: CommerceSession;
  readonly quote_result: CreateDraftQuoteResult;
};

export type QuoteOperationRequest = MutationContext & {
  readonly quoteId: string;
  readonly sessionId?: string;
};

export type EditDraftQuoteRequest = QuoteOperationRequest & {
  readonly edits: readonly QuoteEdit[];
};

export type QuoteOperationResult = {
  readonly quote: Quote;
  readonly event: CommerceEvent;
  readonly replayed: boolean;
};

export type EditDraftQuoteResult = QuoteOperationResult & {
  readonly diff: readonly QuoteDiffEntry[];
};

export type IssueMandateRequest = MutationContext & {
  readonly sessionId: string;
  readonly mandateId: string;
  readonly ttlSeconds: number;
};

export type MandateOperationRequest = MutationContext & {
  readonly sessionId: string;
  readonly mandateId: string;
};

export type ConsumeMandateRequest = MandateOperationRequest & {
  /**
   * The actual durable instant this consumption was decided (e.g. when a
   * downstream execution outcome was confirmed). Defaults to `now`.
   *
   * `now` remains the eligibility basis for the Mandate/Quote
   * active-and-unexpired checks: a Mandate proven valid at an earlier instant
   * (reservation) must not be blocked from consumption by TTL expiry that only
   * elapsed afterward, while dispatch was in flight. `finalizedAt` is what gets
   * stamped as `consumed_at` and the `mandate_consumed` Event's `occurred_at` —
   * it must reflect when consumption was truly decided, not when the
   * authorization was originally granted.
   */
  readonly finalizedAt?: number;
};

export type IssueMandateResult = {
  readonly mandate: MandateRecord;
  readonly events: readonly CommerceEvent[];
};

export type ValidateMandateRequest = {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly mandateId: string;
  readonly now: number;
};

export type ValidateMandateResult =
  | { readonly valid: true; readonly mandate: MandateRecord }
  | { readonly valid: false; readonly reason: string; readonly mandate?: MandateRecord };

export type MandateLifecycleResult = {
  readonly mandate: MandateRecord;
  readonly event: CommerceEvent;
  readonly replayed: boolean;
};

/**
 * Reserve a durable execution attempt. The returned attempt is persisted before
 * any adapter call; `execution_attempt_id` is the provider idempotency key.
 */
export type ReserveExecutionRequest = MutationContext & {
  readonly sessionId: string;
  readonly mandateId: string;
  readonly executionAttemptId: string;
  readonly adapterId: string;
};

export type ReserveExecutionResult = {
  readonly execution: ExecutionAttempt;
  readonly events: readonly CommerceEvent[];
  readonly replayed: boolean;
};

/** Apply a dispatch outcome to a reserved (pending) attempt. */
export type FinalizeExecutionRequest = MutationContext & {
  readonly sessionId: string;
  readonly mandateId: string;
  readonly executionAttemptId: string;
  readonly outcome: ExecutionAdapterOutcome;
};

/** Apply a reconciliation outcome to an in_doubt attempt. */
export type ReconcileExecutionRequest = FinalizeExecutionRequest;

export type ExecutionOutcomeResult = {
  readonly execution: ExecutionAttempt;
  /** Present only when this outcome consumed the Mandate. */
  readonly mandate?: MandateRecord;
  readonly events: readonly CommerceEvent[];
  readonly replayed: boolean;
};
