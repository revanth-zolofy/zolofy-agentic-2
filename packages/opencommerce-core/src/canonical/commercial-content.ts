/**
 * THE single definition of "commercially influential content".
 *
 * This one module decides both:
 *   1. what enters the contract-hash preimage, and
 *   2. what the publication trust gate governs.
 *
 * Keeping them derived from the same function is deliberate: it is
 * structurally impossible for a value to influence commerce yet escape the
 * authority gate, and no field-name blacklist is involved anywhere.
 */

import type { CommerceContractV0, UnhashedContract } from '../contract/types.ts';

/** Fields whose content defines the commerce itself. */
export const COMMERCIAL_FIELDS = [
  'merchant_id',
  'schema_version',
  'offerings',
  'inputs',
  'pricing',
  'rules',
  'policies',
  'tax_treatment',
  'quote_ttl',
] as const;

/**
 * Fields excluded from the preimage.
 *
 * `trust` is excluded on purpose: confirming an extracted price changes who
 * vouches for it, not the commerce it describes, so the commercial identity
 * of the contract must not move underneath a merchant review.
 */
export const NON_COMMERCIAL_FIELDS = [
  'contract_id',
  'version',
  'status',
  'contract_hash',
  'metadata',
  'trust',
  'created_at',
  'updated_at',
] as const;

export type CommercialField = (typeof COMMERCIAL_FIELDS)[number];

/** Project a contract down to exactly its commercial content. */
export function commercialContent(
  contract: CommerceContractV0 | UnhashedContract,
): Record<string, unknown> {
  const source = contract as unknown as Record<string, unknown>;
  const projection: Record<string, unknown> = {};
  for (const field of COMMERCIAL_FIELDS) {
    const value = source[field];
    if (value !== undefined) projection[field] = value;
  }
  return projection;
}

/* ── path enumeration (RFC 6901 style, used by the trust gate) ── */

function escapeToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

function walk(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      walk(value[index], `${path}/${index}`, out);
    }
    return;
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      walk(record[key], `${path}/${escapeToken(key)}`, out);
    }
    return;
  }
  // Primitive: this is a commercially influential leaf.
  out.push(path);
}

/**
 * Every leaf path inside commercial content. The trust gate walks exactly
 * this list, so the set of governed values can never drift from the set of
 * hashed values.
 */
export function commercialLeafPaths(
  contract: CommerceContractV0 | UnhashedContract,
): string[] {
  const paths: string[] = [];
  walk(commercialContent(contract), '', paths);
  return paths;
}

/** True when `candidate` is the same path as, or nested beneath, `ancestor`. */
export function isPathWithin(candidate: string, ancestor: string): boolean {
  return candidate === ancestor || candidate.startsWith(`${ancestor}/`);
}
