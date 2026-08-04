/**
 * The single rounding rule for commercial arithmetic.
 *
 * HALF_UP_AWAY_FROM_ZERO: exact halves round away from zero on both signs,
 * so  2.5 ->  3  and  -2.5 -> -3. Applied ONCE, at the end of a line item.
 */

import { MoneyError } from '../errors.ts';

export const ROUNDING_MODE = 'HALF_UP_AWAY_FROM_ZERO';
export type RoundingMode = typeof ROUNDING_MODE;

/**
 * Divide `numerator` by `denominator` (denominator > 0) rounding halves away
 * from zero. All arithmetic is BigInt — no floating point is involved.
 */
export function divRoundHalfUpAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new MoneyError('INVALID_RATIONAL', 'Denominator must be a positive integer');
  }
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const quotient = magnitude / denominator;
  const remainder = magnitude % denominator;
  // remainder/denominator >= 1/2  <=>  2*remainder >= denominator
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}
