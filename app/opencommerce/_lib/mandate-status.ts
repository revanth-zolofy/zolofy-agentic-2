/* ------------------------------------------------------------------ */
/*  How a Mandate's status should be read.                             */
/*                                                                     */
/*  Pure and framework-free, so both the client trace timeline and     */
/*  server-side projections can share one definition. It previously    */
/*  lived inside the timeline component, which is a `'use client'`     */
/*  module: importing a plain function across that boundary from       */
/*  server code is not something to rely on, and two copies of a rule  */
/*  about spent authority is exactly the duplication worth avoiding.   */
/* ------------------------------------------------------------------ */

import type { MandateRecord } from '../../../packages/opencommerce-core/src/index';

export type EffectiveMandateStatus = 'active' | 'lapsed' | 'consumed' | 'expired' | 'revoked';

/**
 * A Mandate's status as a reader should act on it.
 *
 * Expiry in Core is derived, never scheduled: a Mandate whose TTL has passed
 * stays `active` in storage until some operation lazily expires it. Showing
 * that as "active" would tell a buyer they hold usable authority when they do
 * not, so the lapse is surfaced here from the record's own expires_at.
 */
export function effectiveMandateStatus(
  mandate: MandateRecord,
  now: number,
): EffectiveMandateStatus {
  if (mandate.status !== 'active') return mandate.status;
  return now >= Date.parse(mandate.body.expires_at) ? 'lapsed' : 'active';
}
