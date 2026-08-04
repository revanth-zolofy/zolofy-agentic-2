/**
 * Input normalization.
 *
 * Buyer inputs arrive untrusted. They are validated against the contract's
 * declared `inputs`, defaulted where the contract says so, and rejected
 * otherwise. Nothing is coerced silently: "3" is not 3, because a caller
 * that sends a string for an integer input has a bug worth surfacing.
 */

import type { InputDefinition } from '../contract/types.ts';
import type { InputValue, NormalizedInputs, RawInputs, UnresolvableReason } from './types.ts';

export type NormalizationOutcome = {
  readonly inputs: NormalizedInputs;
  readonly missing: readonly InputDefinition[];
  readonly reasons: readonly UnresolvableReason[];
};

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

export function normalizeInputs(
  definitions: readonly InputDefinition[],
  raw: RawInputs,
): NormalizationOutcome {
  const inputs: Record<string, InputValue> = {};
  const missing: InputDefinition[] = [];
  const reasons: UnresolvableReason[] = [];

  definitions.forEach((definition, index) => {
    const path = `/inputs/${index}`;
    const supplied = Object.prototype.hasOwnProperty.call(raw, definition.key)
      ? raw[definition.key]
      : undefined;
    const value = hasValue(supplied) ? supplied : definition.default;

    if (!hasValue(value)) {
      if (definition.required === true) missing.push(definition);
      return;
    }

    switch (definition.type) {
      case 'integer': {
        if (typeof value !== 'number' || !Number.isInteger(value)) {
          reasons.push({
            code: 'invalid_input_value',
            path,
            detail: `Input "${definition.key}" must be an integer`,
          });
          return;
        }
        if (definition.min !== undefined && value < definition.min) {
          reasons.push({
            code: 'invalid_input_value',
            path,
            detail: `Input "${definition.key}" is below the minimum of ${definition.min}`,
          });
          return;
        }
        if (definition.max !== undefined && value > definition.max) {
          reasons.push({
            code: 'invalid_input_value',
            path,
            detail: `Input "${definition.key}" exceeds the maximum of ${definition.max}`,
          });
          return;
        }
        inputs[definition.key] = value;
        return;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          reasons.push({
            code: 'invalid_input_value',
            path,
            detail: `Input "${definition.key}" must be a boolean`,
          });
          return;
        }
        inputs[definition.key] = value;
        return;
      }
      case 'select': {
        if (typeof value !== 'string' || !(definition.options ?? []).includes(value)) {
          reasons.push({
            code: 'invalid_input_value',
            path,
            detail: `Input "${definition.key}" must be one of the declared options`,
          });
          return;
        }
        inputs[definition.key] = value;
        return;
      }
      case 'text': {
        if (typeof value !== 'string') {
          reasons.push({
            code: 'invalid_input_value',
            path,
            detail: `Input "${definition.key}" must be a string`,
          });
          return;
        }
        inputs[definition.key] = value;
        return;
      }
      default:
        return;
    }
  });

  return { inputs, missing, reasons };
}
