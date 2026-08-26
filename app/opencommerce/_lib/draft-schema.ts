/* ------------------------------------------------------------------ */
/*  Merchant Lab authoring document — the shape a merchant edits.      */
/*                                                                     */
/*  AUTHORING MODEL != RUNTIME MODEL, but here they are drawn from the  */
/*  same vocabulary on purpose. CommerceContractV0 already IS a closed, */
/*  declarative description of commerce — offering types/items, typed   */
/*  buyer inputs, pricing rules, filter/require/enable rules, policies,  */
/*  tax treatment. There is no separate "richer" authoring language to   */
/*  invent without either duplicating that vocabulary or reintroducing   */
/*  the old browser-local PilotFlow/slot model this task explicitly      */
/*  does not want touched.                                              */
/*                                                                     */
/*  So the authoring document is exactly that vocabulary, minus the      */
/*  bookkeeping a draft does not have yet (schema_version, status,       */
/*  contract_hash, version, timestamps) — those are added by the         */
/*  compiler at compile time, not carried in the edited document.        */
/*                                                                     */
/*  Money is authored in MAJOR units (a merchant types "182.50", not     */
/*  18250) because that is what a person editing a price expects to      */
/*  type. Everything downstream of the compiler still deals only in      */
/*  integer minor units — the conversion happens once, at the boundary.  */
/* ------------------------------------------------------------------ */

import type {
  CommerceContractV0,
  CurrencyCode,
  InputDefinition,
  OfferingTypeSchema,
  Policy,
  PricingRule,
  Rule,
  TaxTreatment,
} from '../../../packages/opencommerce-core/src/index';
import { exponentOf } from '../../../packages/opencommerce-core/src/money/currency.ts';

/** An offering item whose money fields are authored in major units. */
export type DraftOfferingItem = {
  readonly id: string;
  readonly type: string;
  readonly active: boolean;
  /** Money fields are `string` major-unit decimals (e.g. "182.50"); every
   *  other field type matches its Core `OfferingValue` representation. */
  readonly values: Readonly<Record<string, string | number | boolean | readonly string[]>>;
};

/** Where an authored value came from. Absent provenance means the merchant
 *  typed it, which is merchant authority by definition. */
export type DraftValueSource = 'website_import' | 'curated_import';

/** `extracted` — proposed by an importer, never reviewed by a person.
 *  `merchant_confirmed` — the merchant confirmed it, or edited it (editing
 *  is confirmation: the value that stands is now the one they typed). */
export type DraftValueStatus = 'extracted' | 'merchant_confirmed';

/**
 * Authoring/workflow metadata for one imported value.
 *
 * AUTHORING ONLY. This never reaches CommerceContractV0: the compiler
 * builds its contract field by field and does not read this, and the
 * publish gate guarantees nothing `extracted` can be published in the
 * first place — so a published contract has no unconfirmed value for a
 * runtime annotation to describe. Core's own `trust` model stays exactly
 * as it was, and the runtime learns nothing new.
 */
export type DraftValueProvenance = {
  readonly source: DraftValueSource;
  readonly status: DraftValueStatus;
  /** Source reference, where the importer captured one. */
  readonly source_url?: string;
  readonly source_title?: string;
  readonly source_excerpt?: string;
  readonly extracted_at?: string;
};

/**
 * Review state for the imported COMMERCE STRUCTURE, as opposed to the
 * individual values `DraftValueProvenance` covers.
 *
 * Field provenance can only ever describe an offering's field value,
 * because that is the only thing an extractor proposes value-by-value.
 * The rest of what an import produces — the buyer variables, the pricing
 * rules, the constraint rules, the policies, the currency — is generated
 * wholesale from a vertical template. No single value in it has a source
 * URL, yet together it decides what a buyer is asked, how a price is
 * computed, and which offerings are eligible at all.
 *
 * Confirming a scraped nightly rate says nothing about whether the
 * merchant agrees that price should be multiplied by `nights`. So the
 * structure carries its own, separate assertion, and publication requires
 * both. Absent for a manually authored draft, which needs no import
 * review at all.
 */
export type DraftStructureReview = {
  readonly source: DraftValueSource;
  readonly status: DraftValueStatus;
  readonly reviewed_at?: string;
};

export type MerchantLabDraftDocument = {
  readonly contract_id: string;
  readonly currency: CurrencyCode;
  readonly offerings: {
    readonly types: readonly OfferingTypeSchema[];
    readonly items: readonly DraftOfferingItem[];
  };
  readonly inputs: readonly InputDefinition[];
  /** Pricing rule factors are authored as decimal strings (e.g. "1.5"),
   *  converted to exact Rationals only at compile time. */
  readonly pricing: readonly DraftPricingRule[];
  readonly rules: readonly Rule[];
  readonly policies: readonly Policy[];
  readonly tax_treatment: TaxTreatment;
  readonly metadata: Readonly<Record<string, string>>;
  /** Imported values only, keyed by `offeringValuePointer(...)`. A value
   *  with no entry here was authored by the merchant. See draft-provenance.ts. */
  readonly provenance?: Readonly<Record<string, DraftValueProvenance>>;
  /** Present only on a draft whose commerce structure came from an import.
   *  Absent means the merchant built the structure themselves. */
  readonly imported_structure?: DraftStructureReview;
};

export type DraftPricingRule = Omit<PricingRule, 'factor' | 'conditional_factors'> & {
  readonly factor?: string;
  readonly conditional_factors?: readonly { readonly input: string; readonly factor: string }[];
};

export function emptyDraftDocument(contractId: string, currency: CurrencyCode): MerchantLabDraftDocument {
  return {
    contract_id: contractId,
    currency,
    offerings: { types: [], items: [] },
    inputs: [],
    pricing: [],
    rules: [],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    metadata: {},
  };
}

function minorToMajorString(amountMinor: number, currency: CurrencyCode): string {
  const exponent = exponentOf(currency);
  const scale = 10 ** exponent;
  const sign = amountMinor < 0 ? '-' : '';
  const absolute = Math.abs(amountMinor);
  const whole = Math.trunc(absolute / scale);
  const fraction = String(absolute % scale).padStart(exponent, '0');
  return exponent === 0 ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

function rationalToDecimalString(rational: { readonly n: number; readonly d: number }): string {
  if (rational.d === 1) return String(rational.n);
  // Exact only when the denominator is a power of 10 — which is the only
  // shape `exactRational` (the inverse, used at compile time) ever produces
  // from a decimal string. Anything else falls back to a fraction so no
  // precision is silently lost round-tripping through the editor.
  const asDecimal = rational.n / rational.d;
  const rendered = String(asDecimal);
  if (!rendered.includes('e') && !rendered.includes('E')) {
    const reparsed = Number(rendered);
    if (reparsed * rational.d === rational.n) return rendered;
  }
  return `${rational.n}/${rational.d}`;
}

/**
 * Bootstrap an editable draft document from a PUBLISHED Core contract.
 *
 * This is a straight, lossless field copy — never a reconstruction. Every
 * field it reads already lives on `CommerceContractV0` in exactly the shape
 * the draft document uses (offerings, inputs, pricing, rules, policies, tax
 * treatment); nothing here is guessed or reverse-engineered from a lossier
 * upstream format. The one field that changes shape is money: Core stores
 * integer minor units, and the editor authors major-unit decimal strings.
 *
 * This deliberately does NOT attempt to recover the legacy PilotFlow/slot
 * authoring format that originally produced a contract like Walkthrough
 * Inn's v41 through the old website-import adapter. That format is a
 * separate, richer, lossily-mapped concept (see core-adapter.ts) unrelated
 * to this authoring document, and is left untouched.
 */
export function bootstrapDraftDocumentFromPublished(
  contract: CommerceContractV0,
): MerchantLabDraftDocument {
  const currency = inferCurrency(contract);
  return {
    contract_id: contract.contract_id,
    currency,
    offerings: {
      types: contract.offerings.types,
      items: contract.offerings.items.map((item) => ({
        id: item.id,
        type: item.type,
        active: item.active,
        values: Object.fromEntries(
          Object.entries(item.values).map(([key, value]) => [
            key,
            isMoney(value) ? minorToMajorString(value.amount_minor, value.currency) : value,
          ]),
        ),
      })),
    },
    inputs: contract.inputs,
    pricing: contract.pricing.map((rule): DraftPricingRule => ({
      id: rule.id,
      offering_type: rule.offering_type,
      base_field: rule.base_field,
      ...(rule.quantity_inputs === undefined ? {} : { quantity_inputs: rule.quantity_inputs }),
      ...(rule.selection === undefined ? {} : { selection: rule.selection }),
      ...(rule.unit_note === undefined ? {} : { unit_note: rule.unit_note }),
      ...(rule.factor === undefined ? {} : { factor: rationalToDecimalString(rule.factor) }),
      ...(rule.conditional_factors === undefined
        ? {}
        : {
            conditional_factors: rule.conditional_factors.map((entry) => ({
              input: entry.input,
              factor: rationalToDecimalString(entry.factor),
            })),
          }),
    })),
    rules: contract.rules,
    policies: contract.policies,
    tax_treatment: contract.tax_treatment,
    metadata: contract.metadata,
  };
}

function isMoney(value: unknown): value is { readonly currency: CurrencyCode; readonly amount_minor: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { currency?: unknown }).currency === 'string' &&
    typeof (value as { amount_minor?: unknown }).amount_minor === 'number'
  );
}

/** Every money field in a published contract already shares one currency
 *  (Core rejects a mismatched one at resolution time), so the first money
 *  value found is authoritative for the whole draft's currency. */
function inferCurrency(contract: CommerceContractV0): CurrencyCode {
  for (const item of contract.offerings.items) {
    for (const value of Object.values(item.values)) {
      if (isMoney(value)) return value.currency;
    }
  }
  return 'USD';
}
