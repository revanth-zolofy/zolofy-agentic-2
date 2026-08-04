/**
 * Trust / review state.
 *
 * AI proposes or interprets. Merchant authority authorizes. Deterministic
 * code calculates. A value that only an extractor has ever vouched for
 * carries no commercial authority.
 */

import { commercialLeafPaths, isPathWithin } from '../canonical/commercial-content.ts';
import type { CommerceContractV0, ReviewState, TrustAnnotation } from './types.ts';

export const REVIEW_STATES: readonly ReviewState[] = Object.freeze([
  'extracted',
  'confirmed',
  'edited',
  'rejected',
]);

export function isReviewState(value: unknown): value is ReviewState {
  return typeof value === 'string' && (REVIEW_STATES as readonly string[]).includes(value);
}

/**
 * States that cannot authorize commerce.
 *  - `extracted`: proposed by a machine, never reviewed by the merchant
 *  - `rejected`: the merchant explicitly refused the value
 */
export const BLOCKING_STATES: readonly ReviewState[] = Object.freeze(['extracted', 'rejected']);

/** States a merchant has stood behind. */
export const AUTHORIZING_STATES: readonly ReviewState[] = Object.freeze(['confirmed', 'edited']);

export function isBlockingState(state: ReviewState): boolean {
  return BLOCKING_STATES.includes(state);
}

/**
 * Default when no annotation covers a path: the value was authored directly
 * by the merchant, so it is treated as confirmed. Importers MUST annotate
 * everything they propose — that obligation is enforced by validation
 * (dangling annotations are rejected) and by the importer's own contract.
 */
export const DEFAULT_REVIEW_STATE: ReviewState = 'confirmed';

/** Annotation governing `path`, honouring ancestor annotations. */
export function annotationFor(
  contract: CommerceContractV0,
  path: string,
): TrustAnnotation | undefined {
  let best: TrustAnnotation | undefined;
  for (const annotation of contract.trust) {
    if (!isPathWithin(path, annotation.path)) continue;
    // Prefer the most specific (longest) matching ancestor.
    if (best === undefined || annotation.path.length > best.path.length) {
      best = annotation;
    }
  }
  return best;
}

export function reviewStateAt(contract: CommerceContractV0, path: string): ReviewState {
  return annotationFor(contract, path)?.state ?? DEFAULT_REVIEW_STATE;
}

/**
 * Every commercially influential leaf, derived from the same projection used
 * to build the hash preimage.
 */
export function commerciallyInfluentialPaths(contract: CommerceContractV0): string[] {
  return commercialLeafPaths(contract);
}
