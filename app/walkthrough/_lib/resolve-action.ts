'use server';

/* ------------------------------------------------------------------ */
/*  Interactive resolution for the public walkthrough.                 */
/*                                                                     */
/*  This runs the REAL Core resolver — the same pure function the      */
/*  Quote factory calls — against the merchant's authoritative         */
/*  published Contract. The price a visitor sees is therefore computed */
/*  by the merchant's own rules, not by anything written for the demo. */
/*                                                                     */
/*  IT WRITES NOTHING. `resolve()` performs no I/O, reads no clock and */
/*  persists nothing; this action creates no Commerce Session, no      */
/*  Quote, no Mandate and no event. A visitor moving the nights        */
/*  control leaves no trace in the database, which is the only         */
/*  responsible way to expose resolution on a public page.             */
/*                                                                     */
/*  Rejections are Core's own. An out-of-range value comes back as the */
/*  resolver's UnresolvableReason, so what a visitor reads is the      */
/*  merchant's real constraint rather than a validation message        */
/*  invented on the client.                                            */
/* ------------------------------------------------------------------ */

import { resolve } from '../../../packages/opencommerce-core/src/resolver/index';
import { readPublishedCoreContract } from '../../opencommerce/_server/application';
import { WALKTHROUGH_MERCHANT, type SafeLineItem, type SafeMoney } from './projection';

export type ResolveOutcome =
  | {
      readonly kind: 'resolved';
      readonly total: SafeMoney;
      readonly lineItems: readonly SafeLineItem[];
      readonly contractId: string;
      readonly contractVersion: number;
      readonly contractHash: string;
      readonly inputs: Readonly<Record<string, string | number | boolean>>;
    }
  | { readonly kind: 'missing_inputs'; readonly missing: readonly string[] }
  | { readonly kind: 'unresolvable'; readonly reasons: readonly string[] }
  | { readonly kind: 'unavailable' };

/**
 * Resolve `nights` against the published contract.
 *
 * The argument is deliberately a single scalar rather than an input map: a
 * public action should accept the narrowest thing that does the job. Out-of-
 * range values are NOT filtered here — the whole point is that the contract's
 * own bounds decide, and that a visitor reads the merchant's real constraint
 * rather than a message this page invented.
 */
export async function resolveNights(nights: number | null): Promise<ResolveOutcome> {
  if (nights !== null && !Number.isSafeInteger(nights)) {
    return { kind: 'unresolvable', reasons: ['Nights must be a whole number.'] };
  }

  let contract;
  try {
    contract = await readPublishedCoreContract(WALKTHROUGH_MERCHANT);
  } catch {
    return { kind: 'unavailable' };
  }
  if (contract === null) return { kind: 'unavailable' };

  // An empty field is genuinely "no input", so the resolver answers with its
  // own missing_inputs result rather than a message written here.
  const outcome = resolve(contract, nights === null ? {} : { nights });

  if (outcome.status === 'missing_inputs') {
    return { kind: 'missing_inputs', missing: outcome.missing.map((input) => input.label) };
  }
  if (outcome.status === 'unresolvable') {
    return { kind: 'unresolvable', reasons: outcome.reasons.map((reason) => reason.detail) };
  }

  const result = outcome.result;
  return {
    kind: 'resolved',
    total: { amountMinor: result.total.amount_minor, currency: result.total.currency },
    lineItems: result.line_items.map((line) => ({
      lineId: line.line_id,
      name: line.name,
      amount: { amountMinor: line.amount.amount_minor, currency: line.amount.currency },
      unitNote: line.unit_note ?? null,
      appliedRules: [...line.applied_rules],
      quantityInputs: [...line.quantity_inputs],
    })),
    contractId: result.contract_id,
    contractVersion: result.contract_version,
    contractHash: result.contract_hash,
    inputs: result.inputs,
  };
}
