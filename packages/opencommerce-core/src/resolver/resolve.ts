/**
 * The pure resolver.
 *
 * resolve(contract, inputs) -> ResolutionResult
 *
 * No clock, no ids, no storage, no network, no environment, no provider, no
 * mutation of the contract. The same `contract_hash` and the same inputs
 * always produce the same commercial result.
 *
 * The total is the sum of the final line amounts and is never computed or
 * rounded independently — rounding happens once per line item, inside the
 * PR1 money primitives.
 */

import { MoneyError } from '../errors.ts';
import {
  computeLineItemAmount,
  isMoney,
  sumMoney,
  toBigInt,
  type CurrencyCode,
  type Money,
  type Rational,
} from '../money/index.ts';
import type { CommerceContractV0, OfferingItem, PricingRule } from '../contract/types.ts';
import { normalizeInputs } from './inputs.ts';
import { applyRules } from './rules.ts';
import type {
  CommercialResult,
  LineItem,
  NormalizedInputs,
  RawInputs,
  ResolutionResult,
  UnresolvableReason,
} from './types.ts';

function factorsFor(rule: PricingRule, inputs: NormalizedInputs): Rational[] {
  const factors: Rational[] = [];
  if (rule.factor !== undefined) factors.push(rule.factor);
  for (const conditional of rule.conditional_factors ?? []) {
    if (inputs[conditional.input] === true) factors.push(conditional.factor);
  }
  return factors;
}

type Priced = { readonly item: OfferingItem; readonly amount: Money };

/**
 * Price one candidate. Returns a reason instead of throwing so a single bad
 * offering cannot abort the whole resolution opaquely.
 */
function priceCandidate(
  rule: PricingRule,
  ruleIndex: number,
  item: OfferingItem,
  quantities: readonly number[],
  inputs: NormalizedInputs,
): Priced | UnresolvableReason {
  const base = item.values[rule.base_field];
  if (!isMoney(base)) {
    return {
      code: 'missing_base_price',
      path: `/pricing/${ruleIndex}/base_field`,
      detail: `Offering "${item.id}" has no money value for "${rule.base_field}"`,
      offering_type: rule.offering_type,
      pricing_rule_id: rule.id,
    };
  }
  try {
    const amount = computeLineItemAmount({
      base,
      quantities,
      factors: factorsFor(rule, inputs),
    });
    return { item, amount };
  } catch (error) {
    return {
      code: error instanceof MoneyError && error.code === 'AMOUNT_OVERFLOW' ? 'amount_overflow' : 'invalid_input_value',
      path: `/pricing/${ruleIndex}`,
      detail: error instanceof Error ? error.message : 'Pricing failed',
      offering_type: rule.offering_type,
      pricing_rule_id: rule.id,
    };
  }
}

function isReason(value: Priced | UnresolvableReason): value is UnresolvableReason {
  return 'code' in value;
}

export function resolve(contract: CommerceContractV0, rawInputs: RawInputs = {}): ResolutionResult {
  /* 1 · inputs */
  const normalized = normalizeInputs(contract.inputs, rawInputs);
  if (normalized.missing.length > 0) {
    return { status: 'missing_inputs', missing: normalized.missing };
  }
  if (normalized.reasons.length > 0) {
    return { status: 'unresolvable', reasons: normalized.reasons };
  }
  const inputs = normalized.inputs;

  /* 2 · one line item per pricing rule, in contract array order */
  const lineItems: LineItem[] = [];
  const reasons: UnresolvableReason[] = [];
  const missingQuantityInputs: string[] = [];

  contract.pricing.forEach((rule, ruleIndex) => {
    const active = contract.offerings.items.filter(
      (item) => item.type === rule.offering_type && item.active,
    );
    const { candidates, gate } = applyRules(contract.rules, rule.offering_type, active, inputs);

    if (!gate.enabled) return;

    if (candidates.length === 0) {
      if (gate.required) {
        reasons.push({
          code: 'required_offering_unavailable',
          path: `/pricing/${ruleIndex}`,
          detail: `No "${rule.offering_type}" offering satisfies the contract rules for these inputs`,
          offering_type: rule.offering_type,
          pricing_rule_id: rule.id,
        });
      }
      return;
    }

    /* quantity inputs must be present to price at all */
    const quantities: number[] = [];
    let quantityMissing = false;
    for (const key of rule.quantity_inputs ?? []) {
      const value = inputs[key];
      if (typeof value !== 'number') {
        if (!missingQuantityInputs.includes(key)) missingQuantityInputs.push(key);
        quantityMissing = true;
        continue;
      }
      quantities.push(value);
    }
    if (quantityMissing) return;

    const priced: Priced[] = [];
    for (const candidate of candidates) {
      const outcome = priceCandidate(rule, ruleIndex, candidate, quantities, inputs);
      if (isReason(outcome)) {
        reasons.push(outcome);
        continue;
      }
      priced.push(outcome);
    }
    if (priced.length === 0) return;

    /* selection: the contract decides, the resolver never guesses */
    const strategy = rule.selection ?? 'sole_match';
    let chosen: Priced | undefined;

    if (priced.length === 1) {
      chosen = priced[0];
    } else if (strategy === 'lowest_amount') {
      chosen = priced.reduce((best, current) => {
        const bestAmount = toBigInt(best.amount);
        const currentAmount = toBigInt(current.amount);
        if (currentAmount < bestAmount) return current;
        if (currentAmount > bestAmount) return best;
        // deterministic tie-break on offering id
        return current.item.id < best.item.id ? current : best;
      });
    } else {
      reasons.push({
        code: 'ambiguous_offering_selection',
        path: `/pricing/${ruleIndex}/selection`,
        detail:
          `${priced.length} "${rule.offering_type}" offerings match and the contract declares no ` +
          'selection strategy',
        offering_type: rule.offering_type,
        pricing_rule_id: rule.id,
      });
      return;
    }

    if (chosen === undefined) return;

    lineItems.push({
      line_id: `${rule.id}:${chosen.item.id}`,
      pricing_rule_id: rule.id,
      offering_id: chosen.item.id,
      offering_type: rule.offering_type,
      name: typeof chosen.item.values['name'] === 'string' ? chosen.item.values['name'] : chosen.item.id,
      amount: chosen.amount,
      applied_rules: gate.applied_rules,
      quantity_inputs: [...(rule.quantity_inputs ?? [])],
      ...(rule.unit_note === undefined ? {} : { unit_note: rule.unit_note }),
    });
  });

  /* a pricing rule that needs an absent quantity is a missing-input outcome */
  if (missingQuantityInputs.length > 0) {
    const missing = contract.inputs.filter((definition) =>
      missingQuantityInputs.includes(definition.key),
    );
    if (missing.length > 0) return { status: 'missing_inputs', missing };
  }

  if (reasons.length > 0) return { status: 'unresolvable', reasons };

  if (lineItems.length === 0) {
    return {
      status: 'unresolvable',
      reasons: [
        {
          code: 'no_priceable_offerings',
          path: '/pricing',
          detail: 'No pricing rule produced a line item for these inputs',
        },
      ],
    };
  }

  /* 3 · currency consistency, then total as the sum of final line amounts */
  const first = lineItems[0];
  if (first === undefined) {
    return {
      status: 'unresolvable',
      reasons: [{ code: 'no_priceable_offerings', path: '/pricing', detail: 'No line items' }],
    };
  }
  const currency: CurrencyCode = first.amount.currency;
  const mismatched = lineItems.find((line) => line.amount.currency !== currency);
  if (mismatched !== undefined) {
    return {
      status: 'unresolvable',
      reasons: [
        {
          code: 'currency_mismatch',
          path: '/offerings/items',
          detail: `Line "${mismatched.line_id}" is priced in ${mismatched.amount.currency} but the quote is in ${currency}`,
        },
      ],
    };
  }

  let total: Money;
  try {
    total = sumMoney(currency, lineItems.map((line) => line.amount));
  } catch (error) {
    return {
      status: 'unresolvable',
      reasons: [
        {
          code: 'amount_overflow',
          path: '/pricing',
          detail: error instanceof Error ? error.message : 'Total exceeded the permitted range',
        },
      ],
    };
  }

  const result: CommercialResult = {
    contract_id: contract.contract_id,
    contract_version: contract.version,
    contract_hash: contract.contract_hash,
    merchant_id: contract.merchant_id,
    inputs,
    line_items: lineItems,
    total,
    currency,
    ttl_seconds: contract.quote_ttl.seconds,
  };

  return { status: 'resolved', result };
}
