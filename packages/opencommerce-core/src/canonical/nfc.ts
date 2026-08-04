/**
 * Unicode normalization.
 *
 * Both object keys and string values are normalized to NFC before hashing,
 * so visually identical text that differs only by composition (e.g. "é" as
 * U+00E9 vs "e" + U+0301) produces one and only one contract hash.
 */

export function nfc(value: string): string {
  return value.normalize('NFC');
}
