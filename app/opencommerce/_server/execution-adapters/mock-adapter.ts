/**
 * Mock execution adapter.
 *
 * Performs NO real payment or provider call. It exists so the execution kernel
 * can be exercised end to end while the real adapter seam stays unimplemented.
 *
 * It is deliberately written the way a real adapter must behave:
 *  - `execute` is idempotent per `execution_attempt_id` (the provider
 *    idempotency key): the first outcome decided for an id is remembered and
 *    replayed, so a duplicate submission cannot produce a second effect;
 *  - `reconcile` is a QUERY by the same id and never produces a new effect;
 *  - an unknown outcome is reported as `in_doubt`, never as `failed`.
 *
 * Failure and ambiguity are triggered by SERVER-SIDE sentinels only. There is no
 * request field a caller can set to force an outcome, so a public caller can
 * never fake a success or a failure.
 */

import type {
  ExecutionAdapter,
  ExecutionAdapterOutcome,
  ExecutionAdapterRequest,
} from '../../../../packages/opencommerce-core/src/index';

export const MOCK_ADAPTER_ID = 'mock';

/**
 * Server-side sentinel amounts, in minor units. Chosen to be implausible as
 * real Contract-resolved totals and readable in test output.
 */
export const MOCK_DECLINE_AMOUNT_MINOR = 66_601;
export const MOCK_IN_DOUBT_AMOUNT_MINOR = 66_602;

/** Env override for manual QA, e.g. OC_MOCK_EXECUTION_OUTCOME=in_doubt. */
const OUTCOME_ENVIRONMENT_VARIABLE = 'OC_MOCK_EXECUTION_OUTCOME';

function forcedOutcome(): 'succeeded' | 'failed' | 'in_doubt' | undefined {
  const value = process.env[OUTCOME_ENVIRONMENT_VARIABLE];
  return value === 'succeeded' || value === 'failed' || value === 'in_doubt' ? value : undefined;
}

function decide(request: ExecutionAdapterRequest): ExecutionAdapterOutcome {
  const forced = forcedOutcome();
  const outcome = forced ?? (
    request.amount_minor === MOCK_DECLINE_AMOUNT_MINOR
      ? 'failed'
      : request.amount_minor === MOCK_IN_DOUBT_AMOUNT_MINOR
        ? 'in_doubt'
        : 'succeeded'
  );
  if (outcome === 'failed') {
    return {
      status: 'failed',
      failure_code: 'mock_declined',
      failure_reason: 'Mock adapter declined this amount by server-side sentinel',
    };
  }
  if (outcome === 'in_doubt') {
    return {
      status: 'in_doubt',
      failure_code: 'mock_timeout',
      failure_reason: 'Mock adapter could not confirm the outcome by server-side sentinel',
    };
  }
  return {
    status: 'succeeded',
    provider_reference: `mock:${request.execution_attempt_id}`,
  };
}

/**
 * Process-local memory of decided outcomes. A real adapter delegates this to the
 * provider's own idempotency store; the mock keeps it in memory because it has
 * no downstream system to ask.
 */
const decided = new Map<string, ExecutionAdapterOutcome>();

export class MockExecutionAdapter implements ExecutionAdapter {
  readonly adapterId = MOCK_ADAPTER_ID;

  async execute(request: ExecutionAdapterRequest): Promise<ExecutionAdapterOutcome> {
    const remembered = decided.get(request.execution_attempt_id);
    if (remembered !== undefined) return remembered;
    const outcome = decide(request);
    // An in_doubt result is NOT remembered as final: reconciliation is what
    // resolves it, exactly as a real provider query would.
    if (outcome.status !== 'in_doubt') decided.set(request.execution_attempt_id, outcome);
    return outcome;
  }

  async reconcile(request: ExecutionAdapterRequest): Promise<ExecutionAdapterOutcome> {
    const remembered = decided.get(request.execution_attempt_id);
    if (remembered !== undefined) return remembered;
    // The mock has no durable provider to query, so it honestly reports that it
    // still cannot confirm rather than inventing a definite answer.
    return {
      status: 'in_doubt',
      failure_code: 'mock_unresolved',
      failure_reason: 'Mock adapter has no confirmed record for this idempotency key',
    };
  }
}

/** TEST-ONLY: clear the process-local idempotency memory between cases. */
export function resetMockExecutionAdapter(): void {
  decided.clear();
}

/** TEST-ONLY: seed a confirmed outcome so reconciliation can resolve it. */
export function seedMockExecutionOutcome(
  executionAttemptId: string,
  outcome: ExecutionAdapterOutcome,
): void {
  decided.set(executionAttemptId, outcome);
}

export const mockExecutionAdapter = new MockExecutionAdapter();
