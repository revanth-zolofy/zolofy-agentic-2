/**
 * Commerce Contract v0 — UNSTABLE.
 *
 * Shape notes:
 *  - `offerings` keeps the schema-driven model that the product proved out:
 *    merchant-defined offering *types* (field schemas) plus *items* whose
 *    values conform to their type. Verticals are data, never code.
 *  - `inputs`, `pricing`, `rules` and `policies` are a small, closed,
 *    declarative vocabulary. There is no expression language, no regex and
 *    no executable content anywhere in a contract.
 *  - `trust` annotates commercial values with review state. It is NOT part
 *    of the commercial hash preimage: confirming a value changes its
 *    authority, not the commerce it describes.
 */

import type { Money } from '../money/amount.ts';
import type { Rational } from '../money/rational.ts';
import type { SchemaId } from '../schema-id.ts';

/* ── offerings (schema-driven) ── */

export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'select' | 'boolean' | 'tags';

export type FieldSchema = {
  readonly key: string;
  readonly label: string;
  readonly type: FieldType;
  readonly required?: boolean;
  /** Closed option set for `select` fields. No pattern matching. */
  readonly options?: readonly string[];
  readonly unit?: string;
  readonly help?: string;
};

export type OfferingTypeSchema = {
  readonly key: string;
  readonly label: string;
  readonly label_singular: string;
  readonly description?: string;
  readonly fields: readonly FieldSchema[];
  /** Field keys surfaced as columns by merchant tooling. */
  readonly list_columns: readonly string[];
  /** Declarative parent/child link, e.g. rooms -> properties. */
  readonly relation?: { readonly field_key: string; readonly target_type: string };
};

export type OfferingValue = string | number | boolean | readonly string[] | Money;

export type OfferingItem = {
  readonly id: string;
  readonly type: string;
  readonly active: boolean;
  readonly values: Readonly<Record<string, OfferingValue>>;
};

export type Offerings = {
  readonly types: readonly OfferingTypeSchema[];
  readonly items: readonly OfferingItem[];
};

/* ── inputs (buyer-supplied parameters) ── */

export type InputType = 'integer' | 'select' | 'boolean' | 'text';

export type InputDefinition = {
  readonly key: string;
  readonly label: string;
  readonly type: InputType;
  readonly required?: boolean;
  /** Integer bounds for `integer` inputs. */
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly string[];
  readonly default?: string | number | boolean;
  /** Merchant-authored question used when the value is missing. */
  readonly prompt?: string;
};

/* ── pricing (closed vocabulary) ── */

export type ConditionalFactor = {
  /** Boolean input key; the factor applies when that input is true. */
  readonly input: string;
  readonly factor: Rational;
};

/**
 * How to choose when more than one offering survives the rules.
 *
 * Added in PR2 — the smallest addition that lets a contract express a
 * deterministic choice. Without it the resolver has no merchant-authorised
 * basis for preferring one offering over another, so ambiguity is refused
 * rather than guessed.
 *
 *  - `sole_match`    (default) more than one candidate is unresolvable
 *  - `lowest_amount` choose the cheapest computed line amount; ties break on
 *                    offering id so the outcome is always deterministic
 */
export type SelectionStrategy = 'sole_match' | 'lowest_amount';

export type PricingRule = {
  readonly id: string;
  /** Offering type this rule prices. */
  readonly offering_type: string;
  /** Field on that type holding the base Money value. */
  readonly base_field: string;
  /** Integer input keys multiplied into the amount, e.g. nights, guests. */
  readonly quantity_inputs?: readonly string[];
  /** Unconditional exact factor. */
  readonly factor?: Rational;
  readonly conditional_factors?: readonly ConditionalFactor[];
  /** Defaults to `sole_match` when absent. */
  readonly selection?: SelectionStrategy;
  readonly unit_note?: string;
};

/* ── rules (closed vocabulary, explicit array order) ── */

export type ComparisonOp = 'lte' | 'gte' | 'eq' | 'includes';

export type RuleType = 'filter_offerings' | 'require_offering' | 'enable_when';

export type Rule = {
  readonly id: string;
  readonly type: RuleType;
  readonly offering_type: string;
  /** Field on the offering type being compared (filter_offerings). */
  readonly field?: string;
  readonly op?: ComparisonOp;
  /** Compare against a literal... */
  readonly value?: string | number | boolean;
  /** ...or against a buyer input. Exactly one of `value` / `input`. */
  readonly input?: string;
};

/* ── policies ── */

export type Policy = {
  readonly id: string;
  readonly category: string;
  readonly title: string;
  readonly body: string;
};

/* ── tax + ttl ── */

export type TaxMode = 'tax_exclusive' | 'tax_inclusive' | 'not_specified';

export type TaxTreatment = {
  readonly mode: TaxMode;
  /** Integer basis points. Percentages never appear as floats. */
  readonly rate_bps?: number;
  readonly note?: string;
};

export type QuoteTtl = {
  readonly seconds: number;
};

/* ── trust / review state ── */

export type ReviewState = 'extracted' | 'confirmed' | 'edited' | 'rejected';

export type Provenance = {
  readonly source_uri?: string;
  readonly source_title?: string;
  readonly source_excerpt?: string;
  readonly extracted_at?: string;
  /** Which system proposed the value, e.g. an extraction provider id. */
  readonly producer?: string;
  readonly content_hash?: string;
};

export type TrustAnnotation = {
  /** Canonical path into commercial content, e.g. /offerings/items/0/values/base_rate */
  readonly path: string;
  readonly state: ReviewState;
  readonly provenance?: Provenance;
};

/* ── contract ── */

export type ContractStatus = 'draft' | 'published' | 'archived';

export type CommerceContractV0 = {
  readonly schema_version: SchemaId;
  readonly contract_id: string;
  readonly merchant_id: string;
  readonly version: number;
  readonly status: ContractStatus;
  /** `sha256:<lowercase hex>` over the canonical commercial preimage. */
  readonly contract_hash: string;
  readonly offerings: Offerings;
  readonly inputs: readonly InputDefinition[];
  readonly pricing: readonly PricingRule[];
  readonly rules: readonly Rule[];
  readonly policies: readonly Policy[];
  readonly tax_treatment: TaxTreatment;
  readonly quote_ttl: QuoteTtl;
  /** Flat string map. Never commercially influential. */
  readonly metadata: Readonly<Record<string, string>>;
  /** Review state for commercial values. Excluded from the hash preimage. */
  readonly trust: readonly TrustAnnotation[];
  readonly created_at: string;
  readonly updated_at?: string;
};

/** A contract that has not yet been hashed. */
export type UnhashedContract = Omit<CommerceContractV0, 'contract_hash'> & {
  readonly contract_hash?: string;
};
