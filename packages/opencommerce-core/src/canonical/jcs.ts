/**
 * JCS-style canonical JSON serialization (RFC 8785 shape).
 *
 *  - object keys sorted by UTF-16 code-unit order
 *  - keys and string values NFC-normalized
 *  - no insignificant whitespace
 *  - arrays preserve order
 *  - numbers restricted to safe integers (see below)
 *  - UTF-8 bytes on output
 *
 * The numeric domain is deliberately narrower than RFC 8785: commercial
 * content carries integers only (minor units, basis points, counts), so the
 * ECMAScript double-formatting rules never come into play and there is no
 * representation ambiguity to reason about.
 */

import { ContractValidationError, issue, type ValidationIssue } from '../errors.ts';
import { isForbiddenKey, LIMITS } from '../contract/limits.ts';
import { nfc } from './nfc.ts';

export type CanonicalPrimitive = null | boolean | number | string;
export type CanonicalValue = CanonicalPrimitive | CanonicalValue[] | { [key: string]: CanonicalValue };

function fail(code: Parameters<typeof issue>[0], path: string, message: string): never {
  const issues: ValidationIssue[] = [issue(code, path, message)];
  throw new ContractValidationError(issues);
}

/** UTF-16 code-unit ordering, as required by JCS. */
function compareUtf16(a: string, b: string): number {
  if (a === b) return 0;
  const shorter = Math.min(a.length, b.length);
  for (let index = 0; index < shorter; index += 1) {
    const left = a.charCodeAt(index);
    const right = b.charCodeAt(index);
    if (left !== right) return left - right;
  }
  return a.length - b.length;
}

function serialize(value: unknown, path: string, depth: number): string {
  if (depth > LIMITS.MAX_DEPTH) {
    fail('DEPTH_LIMIT', path, `Nesting exceeds ${LIMITS.MAX_DEPTH}`);
  }

  if (value === null) return 'null';

  const kind = typeof value;

  if (kind === 'boolean') return value === true ? 'true' : 'false';

  if (kind === 'number') {
    const numeric = value as number;
    if (!Number.isFinite(numeric)) {
      fail('NON_CANONICAL_VALUE', path, 'NaN and Infinity cannot be canonicalized');
    }
    if (!Number.isInteger(numeric)) {
      fail(
        'NON_INTEGER_NUMBER',
        path,
        `Commercial content admits integers only (got ${numeric})`,
      );
    }
    if (!Number.isSafeInteger(numeric)) {
      fail('NUMBER_OUT_OF_RANGE', path, 'Integer exceeds the safe integer range');
    }
    // -0 and 0 are numerically equal; emit one representation.
    return Object.is(numeric, -0) ? '0' : String(numeric);
  }

  if (kind === 'string') {
    const text = nfc(value as string);
    if (text.length > LIMITS.MAX_STRING_LENGTH) {
      fail('STRING_LIMIT', path, `String exceeds ${LIMITS.MAX_STRING_LENGTH} characters`);
    }
    // JSON.stringify applies exactly the escaping JCS prescribes for strings.
    return JSON.stringify(text);
  }

  if (kind === 'bigint') {
    fail('NON_CANONICAL_VALUE', path, 'BigInt must be converted before canonicalization');
  }

  if (kind === 'undefined' || kind === 'function' || kind === 'symbol') {
    fail('NON_CANONICAL_VALUE', path, `Value of type ${kind} cannot be canonicalized`);
  }

  if (Array.isArray(value)) {
    if (value.length > LIMITS.MAX_ARRAY_LENGTH) {
      fail('ARRAY_LIMIT', path, `Array exceeds ${LIMITS.MAX_ARRAY_LENGTH} elements`);
    }
    const parts: string[] = [];
    for (let index = 0; index < value.length; index += 1) {
      parts.push(serialize(value[index], `${path}/${index}`, depth + 1));
    }
    return `[${parts.join(',')}]`;
  }

  // Plain object.
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  const normalized: { key: string; original: string }[] = [];

  for (const key of keys) {
    if (isForbiddenKey(key)) {
      fail('FORBIDDEN_KEY', `${path}/${key}`, `Key "${key}" is not permitted`);
    }
    if (key.length > LIMITS.MAX_KEY_LENGTH) {
      fail('KEY_LIMIT', `${path}/${key}`, `Key exceeds ${LIMITS.MAX_KEY_LENGTH} characters`);
    }
    normalized.push({ key: nfc(key), original: key });
  }

  normalized.sort((a, b) => compareUtf16(a.key, b.key));

  const seen = new Set<string>();
  const parts: string[] = [];
  for (const entry of normalized) {
    if (seen.has(entry.key)) {
      // Distinct source keys that collapse to the same NFC form are ambiguous.
      fail('NON_CANONICAL_VALUE', `${path}/${entry.key}`, 'Duplicate key after NFC normalization');
    }
    seen.add(entry.key);
    const child = source[entry.original];
    if (child === undefined) continue; // absent optional fields are omitted
    parts.push(`${JSON.stringify(entry.key)}:${serialize(child, `${path}/${entry.key}`, depth + 1)}`);
  }

  return `{${parts.join(',')}}`;
}

/** Canonical JSON text for any JSON-compatible value. */
export function canonicalize(value: unknown): string {
  return serialize(value, '', 0);
}

/** Canonical JSON encoded as UTF-8 bytes — the hash preimage. */
export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
