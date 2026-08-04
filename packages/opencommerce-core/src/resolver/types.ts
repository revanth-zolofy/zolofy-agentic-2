/**
 * Resolver result types.
 *
 * `resolve()` never throws for commercial outcomes — every failure is a
 * value the caller can render, log, or act on. Only programmer misuse
 * (a malformed contract that never passed validation) raises.
 */

import type { CurrencyCode, Money } from '../money/index.ts';
import type { InputDefinition } from '../contract/types.ts';

/** Normalized buyer inputs: validated, defaulted, integer-only. */
export type InputValue = string | number | boolean;
export type NormalizedInputs = Readonly<Record<string, InputValue>>;

/** Raw, untrusted input map as supplied by a caller. */
export type RawInputs = Readonly<Record<string, unknown>>;

export type LineItem = {
  /**
   * Deterministic identity: derived from the pricing rule and the chosen
   * offering, never random. Re-resolving the same request reproduces it.
   */
  readonly line_id: string;
  readonly pricing_rule_id: string;
  readonly offering_id: string;
  readonly offering_type: string;
  readonly name: string;
  readonly amount: Money;
  /** Rules that were applied to reach this line, in contract array order. */
  readonly applied_rules: readonly string[];
  /** Quantity input keys folded into the amount, in contract array order. */
  readonly quantity_inputs: readonly string[];
  readonly unit_note?: string;
};

export type UnresolvableCode =
  | 'invalid_input_value'
  | 'required_offering_unavailable'
  | 'ambiguous_offering_selection'
  | 'missing_base_price'
  | 'currency_mismatch'
  | 'amount_overflow'
  | 'no_priceable_offerings';

export type UnresolvableReason = {
  readonly code: UnresolvableCode;
  /** Deterministic path into the contract or inputs. */
  readonly path: string;
  readonly detail: string;
  readonly offering_type?: string;
  readonly pricing_rule_id?: string;
};

export type CommercialResult = {
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly merchant_id: string;
  readonly inputs: NormalizedInputs;
  readonly line_items: readonly LineItem[];
  readonly total: Money;
  readonly currency: CurrencyCode;
  /** From the contract. The resolver never reads a clock. */
  readonly ttl_seconds: number;
};

export type ResolutionResult =
  | { readonly status: 'missing_inputs'; readonly missing: readonly InputDefinition[] }
  | { readonly status: 'unresolvable'; readonly reasons: readonly UnresolvableReason[] }
  | { readonly status: 'resolved'; readonly result: CommercialResult };
