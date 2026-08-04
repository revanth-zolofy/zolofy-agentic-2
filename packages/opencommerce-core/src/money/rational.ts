/**
 * Rational multipliers with integer numerator and denominator.
 *
 * Floating-point commercial factors are rejected outright: 0.1 cannot be
 * represented exactly in binary floating point, so it may never enter a
 * price calculation. Percentages are expressed as integer basis points.
 */

import { MoneyError } from '../errors.ts';

export type Rational = {
  readonly n: number;
  readonly d: number;
};

/** 100% expressed in basis points. */
export const BASIS_POINT_SCALE = 10_000;

/** Guard against absurd denominators/numerators reaching BigInt arithmetic. */
export const MAX_RATIONAL_COMPONENT = 1_000_000_000;

function assertIntegerComponent(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new MoneyError('INVALID_RATIONAL', `Rational ${label} must be a finite number`);
  }
  if (!Number.isInteger(value)) {
    throw new MoneyError(
      'FLOAT_FACTOR_REJECTED',
      `Rational ${label} must be an integer — floating-point commercial factors are rejected (got ${value})`,
    );
  }
  if (Math.abs(value) > MAX_RATIONAL_COMPONENT) {
    throw new MoneyError('NUMBER_OUT_OF_RANGE', `Rational ${label} exceeds ${MAX_RATIONAL_COMPONENT}`);
  }
}

export function rational(n: number, d: number): Rational {
  assertIntegerComponent(n, 'numerator');
  assertIntegerComponent(d, 'denominator');
  if (d <= 0) {
    throw new MoneyError('INVALID_RATIONAL', 'Rational denominator must be greater than zero');
  }
  return Object.freeze({ n, d });
}

export function isRational(value: unknown): value is Rational {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { n?: unknown; d?: unknown };
  return (
    typeof candidate.n === 'number' &&
    Number.isInteger(candidate.n) &&
    Math.abs(candidate.n) <= MAX_RATIONAL_COMPONENT &&
    typeof candidate.d === 'number' &&
    Number.isInteger(candidate.d) &&
    candidate.d > 0 &&
    candidate.d <= MAX_RATIONAL_COMPONENT
  );
}

/** Integer basis points -> exact rational. 250 bps === 2.5% === 250/10000. */
export function basisPoints(bps: number): Rational {
  assertIntegerComponent(bps, 'basis points');
  return rational(bps, BASIS_POINT_SCALE);
}

/** Multiplier for "add 250 bps", i.e. 10250/10000. */
export function markupFromBasisPoints(bps: number): Rational {
  assertIntegerComponent(bps, 'basis points');
  return rational(BASIS_POINT_SCALE + bps, BASIS_POINT_SCALE);
}

export const ONE: Rational = Object.freeze({ n: 1, d: 1 });
