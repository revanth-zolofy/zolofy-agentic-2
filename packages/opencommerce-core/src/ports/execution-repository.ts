import type { ExecutionAttempt } from '../execution/types.ts';
import type { MerchantId } from './contract-repository.ts';
import type { MandateId } from './mandate-repository.ts';
import type { SessionId } from './session-repository.ts';

export type ExecutionAttemptId = string;

export interface ExecutionRepository {
  getExecution(
    merchantId: MerchantId,
    executionAttemptId: ExecutionAttemptId,
  ): Promise<ExecutionAttempt | null>;

  listSessionExecutions(
    merchantId: MerchantId,
    sessionId: SessionId,
  ): Promise<readonly ExecutionAttempt[]>;

  /**
   * The single open (pending | in_doubt) attempt for a Mandate, if any.
   * Implementations must lock the row so a concurrent reservation cannot pass.
   */
  getOpenExecutionForMandate(
    merchantId: MerchantId,
    mandateId: MandateId,
  ): Promise<ExecutionAttempt | null>;

  /** Insert a freshly reserved pending attempt. Must fail closed on conflict. */
  putExecution(merchantId: MerchantId, attempt: ExecutionAttempt): Promise<void>;

  /**
   * Compare-and-set an open attempt to its next state. Must fail closed unless
   * the stored row is still in the expected open state.
   */
  transitionExecution(merchantId: MerchantId, attempt: ExecutionAttempt): Promise<void>;
}
