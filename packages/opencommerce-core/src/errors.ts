/**
 * Error taxonomy. Every rejection carries a machine-readable code and the
 * path at which it occurred, so callers can render precise merchant-facing
 * feedback without string matching.
 */

export type IssueCode =
  /* structural */
  | 'NOT_AN_OBJECT'
  | 'MISSING_FIELD'
  | 'UNEXPECTED_TYPE'
  | 'UNKNOWN_FIELD'
  /* security limits */
  | 'FORBIDDEN_KEY'
  | 'DEPTH_LIMIT'
  | 'ARRAY_LIMIT'
  | 'STRING_LIMIT'
  | 'KEY_LIMIT'
  | 'NODE_LIMIT'
  /* identity */
  | 'SCHEMA_VERSION_MISMATCH'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_REFERENCE'
  | 'DANGLING_TRUST_PATH'
  | 'MERCHANT_SCOPE_MISMATCH'
  /* commercial values */
  | 'NON_INTEGER_NUMBER'
  | 'NUMBER_OUT_OF_RANGE'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_RATIONAL'
  | 'FLOAT_FACTOR_REJECTED'
  | 'AMOUNT_OVERFLOW'
  | 'CURRENCY_MISMATCH'
  /* metadata */
  | 'METADATA_NOT_FLAT'
  /* hashing */
  | 'INVALID_HASH_FORMAT'
  | 'HASH_MISMATCH'
  | 'NON_CANONICAL_VALUE'
  /* publication */
  | 'PUBLICATION_BLOCKED';

export type ValidationIssue = {
  readonly code: IssueCode;
  readonly path: string;
  readonly message: string;
};

export function issue(code: IssueCode, path: string, message: string): ValidationIssue {
  return { code, path, message };
}

/** Thrown by assert-style APIs. Carries every issue found, not just the first. */
export class ContractValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[]) {
    const head = issues[0];
    super(
      issues.length === 0
        ? 'Contract validation failed'
        : `Contract validation failed: ${head?.code} at ${head?.path || '/'} — ${head?.message}` +
          (issues.length > 1 ? ` (+${issues.length - 1} more)` : ''),
    );
    this.name = 'ContractValidationError';
    this.issues = issues;
  }
}

/** Raised by money/rational primitives for programmer-level misuse. */
export class MoneyError extends Error {
  readonly code: IssueCode;

  constructor(code: IssueCode, message: string) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
  }
}

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err = { readonly ok: false; readonly issues: readonly ValidationIssue[] };
export type Result<T> = Ok<T> | Err;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err(issues: readonly ValidationIssue[]): Err {
  return { ok: false, issues };
}
