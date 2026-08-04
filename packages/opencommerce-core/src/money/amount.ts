/**
 * Money as integer minor units plus an explicit currency.
 *
 * Minor units cross persistence/API boundaries as `number` (always a safe
 * integer bounded by MAX_AMOUNT_MINOR). All intermediate arithmetic uses
 * BigInt so no commercial value is ever produced by float math.
 */

import { MoneyError } from '../errors.ts';
import { isSupportedCurrency, type CurrencyCode } from './currency.ts';

/** Hard ceiling on any persisted amount, in minor units. */
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;

/**
 * Ceiling for un-rounded intermediates inside a single line-item computation.
 * Generous enough for chained quantities and rationals, tight enough that a
 * hostile contract cannot drive unbounded BigInt growth.
 */
export const MAX_INTERMEDIATE = BigInt(MAX_AMOUNT_MINOR) * 10n ** 12n;

export type Money = {
  readonly currency: CurrencyCode;
  readonly amount_minor: number;
};

export function isValidMinorAmount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Object.is(value, -0) === false &&
    Math.abs(value) <= MAX_AMOUNT_MINOR
  );
}

export function isMoney(value: unknown): value is Money {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { currency?: unknown; amount_minor?: unknown };
  return isSupportedCurrency(candidate.currency) && isValidMinorAmount(candidate.amount_minor);
}

export function money(currency: CurrencyCode, amountMinor: number): Money {
  if (!isSupportedCurrency(currency)) {
    throw new MoneyError('UNSUPPORTED_CURRENCY', `Unsupported currency: ${String(currency)}`);
  }
  if (typeof amountMinor !== 'number' || !Number.isFinite(amountMinor)) {
    throw new MoneyError('UNEXPECTED_TYPE', 'Amount must be a finite number of minor units');
  }
  if (!Number.isInteger(amountMinor)) {
    throw new MoneyError(
      'NON_INTEGER_NUMBER',
      `Amount must be an integer number of minor units (got ${amountMinor})`,
    );
  }
  if (Math.abs(amountMinor) > MAX_AMOUNT_MINOR) {
    throw new MoneyError('AMOUNT_OVERFLOW', `Amount exceeds MAX_AMOUNT_MINOR (${MAX_AMOUNT_MINOR})`);
  }
  return Object.freeze({ currency, amount_minor: amountMinor === 0 ? 0 : amountMinor });
}

export function toBigInt(value: Money): bigint {
  return BigInt(value.amount_minor);
}

/** Convert a BigInt minor amount back to Money, enforcing the persisted range. */
export function fromBigInt(currency: CurrencyCode, amountMinor: bigint): Money {
  const limit = BigInt(MAX_AMOUNT_MINOR);
  if (amountMinor > limit || amountMinor < -limit) {
    throw new MoneyError('AMOUNT_OVERFLOW', `Amount exceeds MAX_AMOUNT_MINOR (${MAX_AMOUNT_MINOR})`);
  }
  return money(currency, Number(amountMinor));
}

export function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError('CURRENCY_MISMATCH', `Cannot combine ${a.currency} with ${b.currency}`);
  }
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return fromBigInt(a.currency, toBigInt(a) + toBigInt(b));
}

export function sumMoney(currency: CurrencyCode, values: readonly Money[]): Money {
  let total = 0n;
  for (const value of values) {
    if (value.currency !== currency) {
      throw new MoneyError('CURRENCY_MISMATCH', `Cannot sum ${value.currency} into ${currency}`);
    }
    total += toBigInt(value);
  }
  return fromBigInt(currency, total);
}
