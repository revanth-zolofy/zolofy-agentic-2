/**
 * ExternalAssertion persistence port -- interface only.
 *
 * Immutable by contract: there is no update or delete method, and no
 * cross-tenant accessor. Implementations MUST reject an insert whose
 * tenant or session does not match the surrounding scope, and MUST verify
 * the payload digest before storing anything.
 */

import type { ExternalAssertion } from '../external-assertion/types.ts';
import type { MerchantId } from './contract-repository.ts';
import type { SessionId } from './session-repository.ts';

export type ExternalAssertionId = string;

export interface ExternalAssertionRepository {
  /** Insert exactly once. An exact immutable replay returns the stored record;
   *  reusing an assertion_id with different immutable content MUST fail. */
  putAssertion(merchantId: MerchantId, assertion: ExternalAssertion): Promise<ExternalAssertion>;

  getAssertion(
    merchantId: MerchantId,
    assertionId: ExternalAssertionId,
  ): Promise<ExternalAssertion | null>;

  /** Assertions for one Session, oldest first. */
  listSessionAssertions(
    merchantId: MerchantId,
    sessionId: SessionId,
  ): Promise<readonly ExternalAssertion[]>;
}
