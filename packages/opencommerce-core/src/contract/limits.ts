/**
 * Structural limits applied before any semantic validation.
 *
 * These exist to bound work and to reject hostile shapes (deep nesting,
 * huge arrays, prototype-polluting keys) regardless of where the document
 * came from — merchant editor, importer, or an untrusted import file.
 */

export const LIMITS = {
  /** Maximum object/array nesting depth of a whole contract document. */
  MAX_DEPTH: 12,
  /** Maximum elements in any single array. */
  MAX_ARRAY_LENGTH: 1_000,
  /** Maximum length of any string value. */
  MAX_STRING_LENGTH: 4_096,
  /** Maximum length of any object key. */
  MAX_KEY_LENGTH: 128,
  /** Maximum total nodes visited while walking a document. */
  MAX_TOTAL_NODES: 20_000,
  /** Identifier fields (ids, keys, merchant_id). */
  MAX_ID_LENGTH: 128,
  MAX_METADATA_ENTRIES: 64,
  MAX_METADATA_VALUE_LENGTH: 512,
  /** quote_ttl bounds, in seconds. */
  MIN_QUOTE_TTL_SECONDS: 1,
  MAX_QUOTE_TTL_SECONDS: 604_800,
  /** Tax rate ceiling in basis points (100% = 10_000). */
  MAX_TAX_RATE_BPS: 100_000,
} as const;

/**
 * Keys rejected anywhere in a document. `__proto__` / `constructor` /
 * `prototype` are the classic prototype-pollution vectors.
 */
export const FORBIDDEN_KEYS: readonly string[] = Object.freeze([
  '__proto__',
  'prototype',
  'constructor',
]);

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.includes(key);
}

/** Identifiers are conservative on purpose: no control characters, no spaces. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= LIMITS.MAX_ID_LENGTH &&
    ID_PATTERN.test(value)
  );
}

/** Basic ISO-8601 instant check (no exotic offsets, must parse). */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

export function isIsoInstant(value: unknown): value is string {
  return typeof value === 'string' && ISO_INSTANT.test(value) && Number.isFinite(Date.parse(value));
}
