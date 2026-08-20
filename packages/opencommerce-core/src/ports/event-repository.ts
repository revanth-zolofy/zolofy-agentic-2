/**
 * Event log port — append-only, tenant-scoped, idempotent.
 *
 * `idempotencyKey` is a required parameter rather than an optional field:
 * a mutating append without one cannot be written.
 */

import type { CommerceEvent } from '../events/types.ts';
import type { MerchantId } from './contract-repository.ts';
import type { QuoteId } from './quote-repository.ts';
import type { SessionId } from './session-repository.ts';

export type AppendResult = {
  /** False when the key was already used — the call was a no-op. */
  readonly appended: boolean;
  /** The stored event: the newly appended one, or the pre-existing one. */
  readonly event: CommerceEvent;
};

export interface EventRepository {
  /**
   * Append one event. Re-appending with a key already seen for this
   * merchant returns the stored event with `appended: false`.
   */
  appendEvent(
    merchantId: MerchantId,
    event: CommerceEvent,
    idempotencyKey: string,
  ): Promise<AppendResult>;

  /** Events for one merchant, oldest first; optionally scoped to a quote. */
  listEvents(merchantId: MerchantId, quoteId?: QuoteId): Promise<readonly CommerceEvent[]>;

  /** Events for one durable Session, oldest first. */
  listSessionEvents(merchantId: MerchantId, sessionId: SessionId): Promise<readonly CommerceEvent[]>;
}
