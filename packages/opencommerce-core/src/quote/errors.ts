import type { QuoteStatus } from './types.ts';

export type QuoteErrorCode =
  | 'QUOTE_IMMUTABLE'
  | 'INVALID_STATUS_TRANSITION'
  | 'UNKNOWN_LINE_ITEM'
  | 'EMPTY_QUOTE'
  | 'TOTAL_NOT_DERIVED'
  | 'INVALID_QUOTE_ID'
  | 'INVALID_CLOCK'
  | 'CURRENCY_MISMATCH';

/**
 * Raised when a caller tries to change a quote it is not allowed to change.
 * This is the structural guard: every mutation path funnels through code
 * that throws this, so an issued quote cannot be edited by accident.
 */
export class QuoteMutationError extends Error {
  readonly code: QuoteErrorCode;
  readonly status?: QuoteStatus;

  constructor(code: QuoteErrorCode, message: string, status?: QuoteStatus) {
    super(message);
    this.name = 'QuoteMutationError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}
