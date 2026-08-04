/**
 * Contract identity: `sha256:<lowercase hex>` over the canonical commercial
 * preimage.
 *
 * The preimage is produced by `commercialContent()` — the same function the
 * publication gate walks — then canonicalized (NFC, sorted keys, UTF-8, no
 * whitespace) and hashed. Two contracts with identical commerce always share
 * a hash regardless of key order, Unicode composition, or non-commercial
 * bookkeeping fields.
 */

import { canonicalBytes } from '../canonical/jcs.ts';
import { commercialContent } from '../canonical/commercial-content.ts';
import type { CommerceContractV0, UnhashedContract } from '../contract/types.ts';
import { err, issue, ok, type Result } from '../errors.ts';
import type { Hasher } from '../ports/hasher.ts';
import { webCryptoHasher } from './web-crypto-hasher.ts';

export const HASH_PREFIX = 'sha256:';

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function isContractHash(value: unknown): value is string {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

/** Canonical preimage text — exposed for debugging and cross-implementation tests. */
export function contractPreimage(contract: CommerceContractV0 | UnhashedContract): string {
  return new TextDecoder().decode(canonicalBytes(commercialContent(contract)));
}

export async function computeContractHash(
  contract: CommerceContractV0 | UnhashedContract,
  hasher: Hasher = webCryptoHasher,
): Promise<string> {
  const bytes = canonicalBytes(commercialContent(contract));
  const hex = await hasher.sha256Hex(bytes);
  return `${HASH_PREFIX}${hex}`;
}

/** Return a copy of `contract` carrying a freshly computed hash. */
export async function withContractHash<T extends UnhashedContract>(
  contract: T,
  hasher: Hasher = webCryptoHasher,
): Promise<T & { contract_hash: string }> {
  const contract_hash = await computeContractHash(contract, hasher);
  return { ...contract, contract_hash };
}

/**
 * Recompute and compare. A stored or imported contract whose declared hash
 * does not match its commercial content is rejected — tampering and silent
 * drift are the same failure here.
 */
export async function verifyContractHash(
  contract: CommerceContractV0,
  hasher: Hasher = webCryptoHasher,
): Promise<Result<string>> {
  if (!isContractHash(contract.contract_hash)) {
    return err([
      issue(
        'INVALID_HASH_FORMAT',
        '/contract_hash',
        'contract_hash must match sha256:<64 lowercase hex characters>',
      ),
    ]);
  }
  const expected = await computeContractHash(contract, hasher);
  if (expected !== contract.contract_hash) {
    return err([
      issue(
        'HASH_MISMATCH',
        '/contract_hash',
        `Declared hash does not match commercial content (expected ${expected})`,
      ),
    ]);
  }
  return ok(expected);
}
