import type { CommerceEvent, EventType } from '../events/types.ts';
import type { Hasher } from '../ports/hasher.ts';
import type { ContractRepository } from '../ports/contract-repository.ts';
import type { EventRepository } from '../ports/event-repository.ts';
import type { QuoteRepository } from '../ports/quote-repository.ts';
import type { Quote, QuoteDiffEntry, QuoteEdit } from '../quote/types.ts';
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
  readonly events: EventRepository;
  readonly eventId: EventIdFactory;
  readonly hasher?: Hasher;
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

export type QuoteOperationRequest = MutationContext & {
  readonly quoteId: string;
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
