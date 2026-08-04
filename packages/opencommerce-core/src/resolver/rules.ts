/**
 * Rule evaluation over the closed Contract v0 vocabulary.
 *
 * Rules are applied in explicit contract array order, and every rule that
 * touches an offering type is recorded so the ordering is observable in the
 * result rather than merely asserted in prose. There is no expression
 * language here: comparisons are the four declared operators over declared
 * fields and declared inputs.
 */

import { isMoney } from '../money/index.ts';
import type { OfferingItem, Rule } from '../contract/types.ts';
import type { NormalizedInputs } from './types.ts';

export type TypeGate = {
  /** False when an `enable_when` rule's boolean input is not true. */
  readonly enabled: boolean;
  /** True when a `require_offering` rule demands a line for this type. */
  readonly required: boolean;
  /** Ids of rules consulted for this type, in contract array order. */
  readonly applied_rules: readonly string[];
};

function comparableValue(value: unknown): number | string | boolean | undefined {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (isMoney(value)) return value.amount_minor;
  return undefined;
}

function compare(op: Rule['op'], left: unknown, right: unknown): boolean {
  const a = comparableValue(left);
  const b = comparableValue(right);

  if (op === 'includes') {
    if (Array.isArray(left)) return left.some((entry) => entry === right);
    if (typeof left === 'string' && typeof right === 'string') return left.includes(right);
    return false;
  }

  if (a === undefined || b === undefined) return false;

  if (op === 'eq') return a === b;

  if (typeof a !== 'number' || typeof b !== 'number') return false;
  if (op === 'lte') return a <= b;
  if (op === 'gte') return a >= b;
  return false;
}

/**
 * Evaluate every rule for one offering type, in array order.
 *
 * `filter_offerings` narrows candidates; `enable_when` gates the type on a
 * boolean input; `require_offering` marks it mandatory.
 */
export function applyRules(
  rules: readonly Rule[],
  offeringType: string,
  candidates: readonly OfferingItem[],
  inputs: NormalizedInputs,
): { candidates: readonly OfferingItem[]; gate: TypeGate } {
  let surviving = candidates;
  let enabled = true;
  let required = false;
  const applied: string[] = [];

  for (const rule of rules) {
    if (rule.offering_type !== offeringType) continue;
    applied.push(rule.id);

    if (rule.type === 'enable_when') {
      if (rule.input === undefined || inputs[rule.input] !== true) enabled = false;
      continue;
    }

    if (rule.type === 'require_offering') {
      required = true;
      continue;
    }

    // filter_offerings
    if (rule.field === undefined) continue;
    const target = rule.input !== undefined ? inputs[rule.input] : rule.value;
    if (target === undefined) continue; // an unset optional input does not filter
    surviving = surviving.filter((item) => compare(rule.op, item.values[rule.field as string], target));
  }

  return { candidates: surviving, gate: { enabled, required, applied_rules: applied } };
}
