/**
 * Line-item arithmetic: multiply first, divide last, round exactly once.
 *
 * Every quantity and factor is folded into a single numerator/denominator
 * pair in BigInt space. Only the final division rounds, so no intermediate
 * rounding error can accumulate across a chain of factors.
 */

import { MoneyError } from '../errors.ts';
import { MAX_INTERMEDIATE, fromBigInt, toBigInt, type Money } from './amount.ts';
import { isRational, type Rational } from './rational.ts';
import { divRoundHalfUpAwayFromZero } from './rounding.ts';

/** Upper bound on chained terms, so a hostile contract cannot fan out work. */
export const MAX_TERMS = 32;

export type LineItemComputation = {
  readonly base: Money;
  /** Integer quantities, e.g. nights x guests. Must be non-negative integers. */
  readonly quantities?: readonly number[];
  /** Exact rational factors, e.g. basis-point markups or seasonal multipliers. */
  readonly factors?: readonly Rational[];
};

function assertIntermediate(value: bigint): void {
  const magnitude = value < 0n ? -value : value;
  if (magnitude > MAX_INTERMEDIATE) {
    throw new MoneyError('AMOUNT_OVERFLOW', 'Intermediate commercial value exceeded the safe range');
  }
}

/**
 * Compute one line item. Returns Money in the base currency, rounded once
 * with HALF_UP_AWAY_FROM_ZERO.
 */
export function computeLineItemAmount(computation: LineItemComputation): Money {
  const quantities = computation.quantities ?? [];
  const factors = computation.factors ?? [];

  if (quantities.length + factors.length > MAX_TERMS) {
    throw new MoneyError('NUMBER_OUT_OF_RANGE', `A line item may combine at most ${MAX_TERMS} terms`);
  }

  let numerator = toBigInt(computation.base);
  let denominator = 1n;

  for (const quantity of quantities) {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
      throw new MoneyError('UNEXPECTED_TYPE', 'Quantity must be a finite number');
    }
    if (!Number.isInteger(quantity)) {
      throw new MoneyError('FLOAT_FACTOR_REJECTED', `Quantity must be an integer (got ${quantity})`);
    }
    if (quantity < 0) {
      throw new MoneyError('NUMBER_OUT_OF_RANGE', 'Quantity must not be negative');
    }
    numerator *= BigInt(quantity);
    assertIntermediate(numerator);
  }

  for (const factor of factors) {
    if (!isRational(factor)) {
      throw new MoneyError('INVALID_RATIONAL', 'Factor must be an integer rational { n, d }');
    }
    numerator *= BigInt(factor.n);
    denominator *= BigInt(factor.d);
    assertIntermediate(numerator);
    assertIntermediate(denominator);
  }

  // Single division, single rounding.
  const rounded = divRoundHalfUpAwayFromZero(numerator, denominator);
  return fromBigInt(computation.base.currency, rounded);
}
