/**
 * The publication gate.
 *
 * Structural, not advisory: a contract cannot reach `published` while any
 * commercially influential value is `extracted` or `rejected`. The gate
 * enumerates leaves from the hash preimage projection, so its scope and the
 * contract's commercial identity can never diverge.
 */

import { ContractValidationError, issue, type ValidationIssue } from '../errors.ts';
import { annotationFor, commerciallyInfluentialPaths, isBlockingState } from './trust.ts';
import type { CommerceContractV0, ReviewState } from './types.ts';

export type PublicationBlocker = {
  readonly path: string;
  readonly state: ReviewState;
  readonly reason: string;
  /** Path of the annotation responsible, when it sits above the leaf. */
  readonly annotated_at: string;
};

export type PublicationDecision = {
  readonly publishable: boolean;
  readonly blockers: readonly PublicationBlocker[];
  /** How many commercially influential leaves were examined. */
  readonly examined: number;
};

const REASON: Record<string, string> = {
  extracted: 'Value was proposed by an extractor and has not been confirmed by the merchant',
  rejected: 'Value was rejected by the merchant',
};

export function evaluatePublication(contract: CommerceContractV0): PublicationDecision {
  const paths = commerciallyInfluentialPaths(contract);
  const blockers: PublicationBlocker[] = [];

  for (const path of paths) {
    const annotation = annotationFor(contract, path);
    if (annotation === undefined) continue;
    if (!isBlockingState(annotation.state)) continue;
    blockers.push({
      path,
      state: annotation.state,
      reason: REASON[annotation.state] ?? 'Value lacks merchant authority',
      annotated_at: annotation.path,
    });
  }

  return { publishable: blockers.length === 0, blockers, examined: paths.length };
}

/** Throws `ContractValidationError` listing every blocking path. */
export function assertPublishable(contract: CommerceContractV0): void {
  const decision = evaluatePublication(contract);
  if (decision.publishable) return;
  const issues: ValidationIssue[] = decision.blockers.map((blocker) =>
    issue('PUBLICATION_BLOCKED', blocker.path, `${blocker.reason} (state: ${blocker.state})`),
  );
  throw new ContractValidationError(issues);
}

/**
 * Guard for a draft -> published transition. Also refuses to publish a
 * contract that is already archived.
 */
export function canTransitionToPublished(contract: CommerceContractV0): PublicationDecision {
  if (contract.status === 'archived') {
    return {
      publishable: false,
      examined: 0,
      blockers: [
        {
          path: '/status',
          state: 'rejected',
          reason: 'An archived contract cannot be published',
          annotated_at: '/status',
        },
      ],
    };
  }
  return evaluatePublication(contract);
}
