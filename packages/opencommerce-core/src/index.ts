/**
 * OpenCommerce Core — v0, UNSTABLE.
 *
 * AI proposes or interprets. Merchant authority authorizes. Deterministic
 * code calculates.
 *
 * This package has zero runtime dependencies, performs no I/O, reads no
 * clock, and knows nothing about any provider, framework or datastore.
 */

export { SCHEMA_ID, CORE_STABILITY, type SchemaId } from './schema-id.ts';

export {
  ContractValidationError,
  MoneyError,
  issue,
  ok,
  err,
  type IssueCode,
  type ValidationIssue,
  type Result,
  type Ok,
  type Err,
} from './errors.ts';

export * from './money/index.ts';
export * from './canonical/index.ts';
export * from './hash/index.ts';
export * from './contract/index.ts';
export * from './resolver/index.ts';
export * from './quote/index.ts';
export * from './session/index.ts';
export * from './mandate/index.ts';
export * from './execution/index.ts';
export * from './external-assertion/index.ts';
export * from './events/index.ts';
export * from './ports/index.ts';
export * from './application/index.ts';
