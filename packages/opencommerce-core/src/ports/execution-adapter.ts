/**
 * Downstream execution adapter boundary.
 *
 * Adapters are NOT a commercial authority. An adapter reports what a downstream
 * provider did; Core alone decides what that means for Mandate and Session state.
 * An adapter must never write Core state.
 *
 * `execution_attempt_id` IS the provider idempotency key. Implementations MUST:
 *  - pass it to the provider's own idempotency mechanism on `execute`, so a
 *    repeated submission of the same attempt cannot produce a second effect;
 *  - implement `reconcile` as a QUERY keyed by the same id — never a
 *    re-submission — so an ambiguous outcome can be resolved without risking a
 *    duplicate downstream effect.
 *
 * Returning `failed` asserts the provider definitely did nothing. If that cannot
 * be established, return `in_doubt`: Core will refuse further execution against
 * the Mandate until reconciliation resolves it. Misreporting an unknown outcome
 * as `failed` is what causes double execution.
 */

export type ExecutionAdapterRequest = {
  /** Stable provider idempotency key for this attempt. */
  readonly execution_attempt_id: string;
  readonly merchant_id: string;
  readonly session_id: string;
  readonly quote_id: string;
  readonly mandate_id: string;
  readonly amount_minor: number;
  readonly currency: string;
};

export type ExecutionAdapterOutcome =
  | { readonly status: 'succeeded'; readonly provider_reference: string }
  | { readonly status: 'failed'; readonly failure_code: string; readonly failure_reason: string }
  | { readonly status: 'in_doubt'; readonly failure_code: string; readonly failure_reason: string };

export interface ExecutionAdapter {
  /** Stable identifier persisted on every attempt this adapter owns. */
  readonly adapterId: string;

  /** Called at most once per execution attempt. */
  execute(request: ExecutionAdapterRequest): Promise<ExecutionAdapterOutcome>;

  /** Query-only resolution of an ambiguous attempt, keyed by execution_attempt_id. */
  reconcile(request: ExecutionAdapterRequest): Promise<ExecutionAdapterOutcome>;
}
