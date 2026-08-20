/**
 * Execution attempts against a signed Mandate.
 *
 * NOTE: this is Core execution authority. It is unrelated to the legacy
 * `dispatch_work_order` MCP tool, which operates on Convex-era trace objects and
 * is not a commercial authority. Nothing here may depend on that path.
 *
 * `execution_attempt_id` is the provider idempotency key. It is generated once
 * at reservation, is immutable, and is handed to the adapter on both `execute`
 * and `reconcile` so a downstream provider can deduplicate a repeated request.
 */

import type { Money } from '../money/index.ts';

export type ExecutionState = 'pending' | 'succeeded' | 'failed' | 'in_doubt';

export const EXECUTION_STATES: readonly ExecutionState[] = Object.freeze([
  'pending',
  'succeeded',
  'failed',
  'in_doubt',
]);

/** States that still hold the Mandate: no further attempt may be reserved. */
export const OPEN_EXECUTION_STATES: readonly ExecutionState[] = Object.freeze([
  'pending',
  'in_doubt',
]);

/** States that can never change again. */
export const TERMINAL_EXECUTION_STATES: readonly ExecutionState[] = Object.freeze([
  'succeeded',
  'failed',
]);

export function isOpenExecutionState(state: ExecutionState): boolean {
  return OPEN_EXECUTION_STATES.includes(state);
}

export function isTerminalExecutionState(state: ExecutionState): boolean {
  return TERMINAL_EXECUTION_STATES.includes(state);
}

export type ExecutionAttempt = {
  readonly execution_attempt_id: string;
  readonly merchant_id: string;
  readonly session_id: string;
  readonly quote_id: string;
  readonly mandate_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  /** Which adapter implementation owns the downstream effect. */
  readonly adapter_id: string;
  /** Exact Mandate total this attempt is bound to. */
  readonly total: Money;
  readonly state: ExecutionState;
  /** Present only when succeeded: opaque downstream reference. */
  readonly provider_reference?: string;
  /** Present when failed or in_doubt. */
  readonly failure_code?: string;
  readonly failure_reason?: string;
  /** How many times reconciliation has run against this attempt. */
  readonly reconcile_count: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly succeeded_at?: string;
  readonly failed_at?: string;
  /** Set the first time the attempt became ambiguous; retained afterwards. */
  readonly in_doubt_at?: string;
};
