/**
 * Currency allowlist.
 *
 * Deliberately small. A currency is only added when a concrete product
 * requirement needs it — an unsupported currency is a validation failure,
 * never a silent pass-through. Exponents are ISO 4217 minor-unit digits.
 */

export const SUPPORTED_CURRENCIES = {
  INR: 2,
  USD: 2,
  EUR: 2,
  AED: 2,
} as const;

export type CurrencyCode = keyof typeof SUPPORTED_CURRENCIES;

export const CURRENCY_CODES: readonly CurrencyCode[] = Object.freeze(
  Object.keys(SUPPORTED_CURRENCIES) as CurrencyCode[],
);

export function isSupportedCurrency(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SUPPORTED_CURRENCIES, value);
}

/** Number of minor-unit digits, e.g. USD -> 2 (cents). */
export function exponentOf(currency: CurrencyCode): number {
  return SUPPORTED_CURRENCIES[currency];
}
