export { resolve } from './resolve.ts';
export { normalizeInputs, type NormalizationOutcome } from './inputs.ts';
export { applyRules, type TypeGate } from './rules.ts';
export type {
  CommercialResult,
  LineItem,
  ResolutionResult,
  UnresolvableReason,
  UnresolvableCode,
  NormalizedInputs,
  RawInputs,
  InputValue,
} from './types.ts';
