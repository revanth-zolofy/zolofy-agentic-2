/* ------------------------------------------------------------------ */
/*  Which authority each recorded event belongs to.                    */
/*                                                                     */
/*  The grouping and the labels mirror the product's own Commerce      */
/*  Trace timeline, so the public walkthrough and the merchant-facing  */
/*  surface classify the same event the same way. Colours are the      */
/*  light-theme tokens declared in ../theme.css.                       */
/* ------------------------------------------------------------------ */

import type { CommerceEvent } from '../../../packages/opencommerce-core/src/index';

export type Authority = 'resolution' | 'merchant' | 'buyer' | 'mandate' | 'execution';

export const AUTHORITY_LABEL: Readonly<Record<Authority, string>> = Object.freeze({
  resolution: 'Resolution',
  merchant: 'Merchant',
  buyer: 'Buyer',
  mandate: 'Mandate',
  execution: 'Execution',
});

export const AUTHORITY_TONE: Readonly<Record<Authority, string>> = Object.freeze({
  resolution: 'var(--wt-resolution)',
  merchant: 'var(--wt-merchant)',
  buyer: 'var(--wt-buyer)',
  mandate: 'var(--wt-mandate)',
  execution: 'var(--wt-execution)',
});

export const AUTHORITY_SOFT: Readonly<Record<Authority, string>> = Object.freeze({
  resolution: 'var(--wt-resolution-soft)',
  merchant: 'var(--wt-merchant-soft)',
  buyer: 'var(--wt-buyer-soft)',
  mandate: 'var(--wt-mandate-soft)',
  execution: 'var(--wt-execution-soft)',
});

/** Every event type Core can append, with the label a reader should see. */
export const EVENT_META: Readonly<
  Record<CommerceEvent['type'], { readonly label: string; readonly authority: Authority; readonly note: string }>
> = Object.freeze({
  intent_received: { label: 'Intent received', authority: 'resolution', note: 'What was asked for' },
  inputs_updated: { label: 'Inputs updated', authority: 'resolution', note: 'The requirement the offer depends on' },
  resolution_started: { label: 'Resolution started', authority: 'resolution', note: 'Priced by the merchant’s own rules' },
  resolution_failed: { label: 'Resolution failed', authority: 'resolution', note: 'No offer could be produced' },
  quote_created: { label: 'Quote created', authority: 'resolution', note: 'An exact, contract-bound offer' },
  merchant_review_requested: { label: 'Merchant review requested', authority: 'merchant', note: 'Sent to the merchant to confirm' },
  quote_edited: { label: 'Quote edited', authority: 'merchant', note: 'The merchant changed the terms before approving' },
  quote_approved: { label: 'Quote approved', authority: 'merchant', note: 'The merchant stands behind these terms' },
  quote_accepted: { label: 'Quote accepted', authority: 'buyer', note: 'The buyer authorized these exact terms' },
  quote_rejected: { label: 'Quote rejected', authority: 'merchant', note: 'The merchant withdrew this offer' },
  mandate_issued: { label: 'Mandate issued', authority: 'mandate', note: 'Transaction authority created' },
  mandate_consumed: { label: 'Mandate consumed', authority: 'mandate', note: 'Authority spent; it cannot be used again' },
  mandate_expired: { label: 'Mandate expired', authority: 'mandate', note: 'Authority lapsed before it was used' },
  mandate_revoked: { label: 'Mandate revoked', authority: 'mandate', note: 'Authority withdrawn' },
  execution_requested: { label: 'Execution requested', authority: 'execution', note: 'Dispatched to the execution adapter' },
  execution_succeeded: { label: 'Execution succeeded', authority: 'execution', note: 'The downstream effect was confirmed' },
  execution_failed: { label: 'Execution failed', authority: 'execution', note: 'Definitely refused downstream' },
  execution_in_doubt: { label: 'Execution in doubt', authority: 'execution', note: 'Outcome unconfirmed; awaiting reconciliation' },
  execution_recovered: { label: 'Execution recovered', authority: 'execution', note: 'Reconciliation resolved the ambiguity' },
});
