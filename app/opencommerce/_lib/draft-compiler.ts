/* ------------------------------------------------------------------ */
/*  Draft -> CommerceContractV0 compiler.                               */
/*                                                                     */
/*  The one deterministic seam between the authoring model and the      */
/*  runtime model. Nothing here is guessed: every field the compiled     */
/*  contract carries comes from a field the merchant actually set in     */
/*  the draft, or from a small number of named, System-policy constants  */
/*  that are documented as such (quote_ttl, offer approval) and were      */
/*  already effectively hardcoded before this task — this compiler does  */
/*  not weaken or reinterpret them.                                      */
/*                                                                     */
/*  trust is always []. A Merchant-Lab-authored value was typed by the    */
/*  merchant directly, so it needs no separate confirmation step: Core's  */
/*  own DEFAULT_REVIEW_STATE for an unannotated leaf is 'confirmed',      */
/*  which is exactly right here and is NOT the same claim as an import    */
/*  pipeline's "extracted, pending review" state.                         */
/*                                                                     */
/*  Uses the SAME Core functions everything else in this repo uses to    */
/*  hash and validate a contract — withContractHash, validateContract —  */
/*  so a Merchant-Lab-published contract carries the identical integrity  */
/*  guarantees as one published through the legacy import adapter.        */
/* ------------------------------------------------------------------ */

import {
  ContractValidationError,
  issue,
  SCHEMA_ID,
  validateContract,
  withContractHash,
  type CommerceContractV0,
  type CurrencyCode,
  type Money,
  type OfferingItem,
  type PricingRule,
  type Rational,
  type UnhashedContract,
  type ValidationIssue,
} from '../../../packages/opencommerce-core/src/index';
import { CoreAdapterError, exactRational, majorToMinor } from './core-adapter';
import type { DraftOfferingItem, DraftPricingRule, MerchantLabDraftDocument } from './draft-schema';

/** `CoreAdapterError` (thrown by the money/rational primitives this module
 *  reuses) and `ContractValidationError` are two different error taxonomies
 *  for the same idea. Both carry a path and a message; only the latter's
 *  `code` is typed against `IssueCode`, so a CoreAdapterError is folded into
 *  a generic but still path-precise issue rather than force-fit onto a code
 *  it was never one of. */
function asIssues(error: unknown): ValidationIssue[] {
  if (error instanceof ContractValidationError) return [...error.issues];
  if (error instanceof CoreAdapterError) {
    return [issue('UNEXPECTED_TYPE', error.path, error.message)];
  }
  throw error;
}

/**
 * Quote lifetime is not yet a merchant-configurable policy anywhere in this
 * repo — the legacy adapter passes the same literal 900 regardless of what
 * the merchant authored. The Merchant Lab UI shows this value labelled
 * "System policy" rather than as an editable field, and the compiler
 * enforces that by never reading a TTL out of the draft document.
 */
export const SYSTEM_QUOTE_TTL_SECONDS = 900;

export type CompileOptions = {
  readonly merchantId: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

function compileMoney(
  raw: string | number | boolean | readonly string[],
  currency: CurrencyCode,
  path: string,
): Money {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new ContractValidationError([
      issue('UNEXPECTED_TYPE', path, 'A money field must be a major-unit decimal string or number'),
    ]);
  }
  return { currency, amount_minor: majorToMinor(raw, currency, path) };
}

function compileOfferingItem(
  item: DraftOfferingItem,
  moneyFieldKeys: ReadonlySet<string>,
  currency: CurrencyCode,
  path: string,
): OfferingItem {
  const values: Record<string, OfferingItem['values'][string]> = {};
  for (const [key, raw] of Object.entries(item.values)) {
    values[key] = moneyFieldKeys.has(key)
      ? compileMoney(raw, currency, `${path}/values/${key}`)
      : (raw as OfferingItem['values'][string]);
  }
  return { id: item.id, type: item.type, active: item.active, values };
}

function compileRational(raw: string, path: string): Rational {
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && String(parsed) === raw.trim()) {
    return exactRational(parsed, path);
  }
  // A "n/d" fraction, as produced when a bootstrapped rational could not be
  // rendered as an exact decimal. Accepted as-authored rather than coerced.
  const match = /^(-?\d+)\/(\d+)$/.exec(raw.trim());
  if (match !== null) {
    const n = Number(match[1]);
    const d = Number(match[2]);
    if (Number.isSafeInteger(n) && Number.isSafeInteger(d) && d > 0) return { n, d };
  }
  throw new ContractValidationError([
    issue('INVALID_RATIONAL', path, `"${raw}" is not a decimal number or exact fraction`),
  ]);
}

function compilePricingRule(rule: DraftPricingRule, path: string): PricingRule {
  return {
    id: rule.id,
    offering_type: rule.offering_type,
    base_field: rule.base_field,
    ...(rule.quantity_inputs === undefined ? {} : { quantity_inputs: rule.quantity_inputs }),
    ...(rule.factor === undefined ? {} : { factor: compileRational(rule.factor, `${path}/factor`) }),
    ...(rule.conditional_factors === undefined
      ? {}
      : {
          conditional_factors: rule.conditional_factors.map((entry, index) => ({
            input: entry.input,
            factor: compileRational(entry.factor, `${path}/conditional_factors/${index}/factor`),
          })),
        }),
    ...(rule.selection === undefined ? {} : { selection: rule.selection }),
    ...(rule.unit_note === undefined ? {} : { unit_note: rule.unit_note }),
  };
}

/**
 * Compile an authoring document into a hashed, validated, still-`draft`
 * CommerceContractV0. Throws `ContractValidationError` — carrying every
 * issue found, not just the first — if the result would not be a valid
 * Core contract. Never persists anything; the caller decides what to do
 * with the result.
 */
export async function compileDraftDocument(
  document: MerchantLabDraftDocument,
  options: CompileOptions,
): Promise<CommerceContractV0> {
  const issues: ValidationIssue[] = [];
  const moneyFieldKeysByType = new Map<string, Set<string>>();
  for (const type of document.offerings.types) {
    moneyFieldKeysByType.set(
      type.key,
      new Set(type.fields.filter((field) => field.type === 'money').map((field) => field.key)),
    );
  }

  const items: OfferingItem[] = [];
  document.offerings.items.forEach((item, index) => {
    const path = `/offerings/items/${index}`;
    const moneyKeys = moneyFieldKeysByType.get(item.type);
    if (moneyKeys === undefined) {
      issues.push(issue('UNKNOWN_REFERENCE', `${path}/type`, `References unknown offering type "${item.type}"`));
      return;
    }
    try {
      items.push(compileOfferingItem(item, moneyKeys, document.currency, path));
    } catch (error) {
      issues.push(...asIssues(error));
    }
  });

  const pricing: PricingRule[] = [];
  document.pricing.forEach((rule, index) => {
    try {
      pricing.push(compilePricingRule(rule, `/pricing/${index}`));
    } catch (error) {
      issues.push(...asIssues(error));
    }
  });

  if (issues.length > 0) throw new ContractValidationError(issues);

  const unhashed: UnhashedContract = {
    schema_version: SCHEMA_ID,
    contract_id: document.contract_id,
    merchant_id: options.merchantId,
    version: options.version,
    status: 'draft',
    offerings: { types: document.offerings.types, items },
    inputs: document.inputs,
    pricing,
    rules: document.rules,
    policies: document.policies,
    tax_treatment: document.tax_treatment,
    quote_ttl: { seconds: SYSTEM_QUOTE_TTL_SECONDS },
    metadata: document.metadata,
    // Directly merchant-authored: nothing here needs a separate
    // confirmation step. See the module comment above.
    trust: [],
    created_at: options.createdAt,
    updated_at: options.updatedAt,
  };

  const hashed = await withContractHash(unhashed);
  const validated = validateContract(hashed);
  if (!validated.ok) throw new ContractValidationError(validated.issues);
  return validated.value;
}
