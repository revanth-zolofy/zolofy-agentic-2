import type { ValidationIssue } from '../errors.ts';

export type ApplicationServiceErrorCode =
  | 'CONTRACT_NOT_FOUND'
  | 'CONTRACT_INVALID'
  | 'CONTRACT_NOT_PUBLISHED'
  | 'CONTRACT_NOT_AUTHORIZED'
  | 'CONTRACT_BINDING_MISMATCH'
  | 'CONTRACT_CHANGED'
  | 'MERCHANT_SCOPE_MISMATCH'
  | 'QUOTE_NOT_EDITABLE'
  | 'INVALID_QUOTE_TRANSITION'
  | 'MERCHANT_APPROVAL_REQUIRED'
  | 'QUOTE_EXPIRED'
  | 'QUOTE_NOT_FOUND'
  | 'QUOTE_TOTAL_INVALID'
  | 'MANDATE_AUTHORITY_UNAVAILABLE'
  | 'MANDATE_NOT_FOUND'
  | 'MANDATE_ACTIVE_CONFLICT'
  | 'MANDATE_BINDING_MISMATCH'
  | 'MANDATE_AUTHORIZATION_INVALID'
  | 'MANDATE_NOT_ACTIVE'
  | 'EXECUTION_AUTHORITY_UNAVAILABLE'
  | 'EXECUTION_NOT_FOUND'
  | 'EXECUTION_OPEN_CONFLICT'
  | 'EXECUTION_NOT_IN_DOUBT'
  | 'EXECUTION_NOT_PENDING'
  | 'EXECUTION_BINDING_MISMATCH'
  | 'IDEMPOTENCY_CONFLICT';

/** Structured use-case failure suitable for mapping at an API boundary. */
export class ApplicationServiceError extends Error {
  readonly code: ApplicationServiceErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly issues?: readonly ValidationIssue[];

  constructor(
    code: ApplicationServiceErrorCode,
    message: string,
    options: {
      readonly details?: Readonly<Record<string, unknown>>;
      readonly issues?: readonly ValidationIssue[];
    } = {},
  ) {
    super(message);
    this.name = 'ApplicationServiceError';
    this.code = code;
    if (options.details !== undefined) this.details = options.details;
    if (options.issues !== undefined) this.issues = options.issues;
  }
}
