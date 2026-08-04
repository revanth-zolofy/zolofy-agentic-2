import {
  MAX_AMOUNT_MINOR,
  MAX_RATIONAL_COMPONENT,
  SCHEMA_ID,
  SUPPORTED_CURRENCIES,
  validateContract,
  withContractHash,
  type CommerceContractV0,
  type CurrencyCode,
  type FieldSchema as CoreFieldSchema,
  type InputDefinition,
  type Money,
  type OfferingItem,
  type OfferingTypeSchema as CoreOfferingTypeSchema,
  type Policy,
  type PricingRule,
  type Rational,
  type ReviewState,
  type Rule,
  type TrustAnnotation,
  type UnhashedContract,
} from '../../../packages/opencommerce-core/src/index';
import type {
  CommerceContract,
  FieldProvenance,
  FieldSchema,
  FlowVariable,
  OfferSlot,
  Offering,
  PilotFlow,
  SlotFilter,
} from './types';

/**
 * PR4's stable browser-local identity: one Core contract per merchant +
 * explicitly selected flow. Legacy version changes do not change identity.
 */
export function coreContractId(merchantSlug: string, flowKey: string): string {
  return `oc:${merchantSlug}:${flowKey}`;
}

export type CoreAdapterReview = {
  readonly currency: 'confirmed';
  readonly generated_projection: 'confirmed';
  readonly reviewed_at: string;
};

export type CoreAdapterOptions = {
  /** Required even for a one-flow merchant: PR4 never guesses flow intent. */
  readonly flowKey: string;
  readonly quoteTtlSeconds: number;
  /** Separate app-owned evidence created by an explicit merchant action. */
  readonly review?: CoreAdapterReview;
};

export type CoreAdapterErrorCode =
  | 'AMBIGUOUS_FLOW'
  | 'FLOW_NOT_FOUND'
  | 'INVALID_IDENTITY'
  | 'INVALID_TIMESTAMP'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_MONEY'
  | 'MONEY_OVERFLOW'
  | 'INVALID_RATIONAL'
  | 'UNSUPPORTED_FIELD_VALUE'
  | 'UNSUPPORTED_INPUT'
  | 'UNSUPPORTED_FILTER'
  | 'UNSUPPORTED_SELECTION'
  | 'UNSUPPORTED_PRICING'
  | 'UNSUPPORTED_FLOW_SEMANTICS'
  | 'INVALID_CONTRACT';

export class CoreAdapterError extends Error {
  readonly code: CoreAdapterErrorCode;
  readonly path: string;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: CoreAdapterErrorCode,
    path: string,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(`${message} (${path})`);
    this.name = 'CoreAdapterError';
    this.code = code;
    this.path = path;
    this.details = details;
  }
}

const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.(\d+))?$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const MAX_IDENTIFIER_LENGTH = 128;

function fail(
  code: CoreAdapterErrorCode,
  path: string,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): never {
  throw new CoreAdapterError(code, path, message, details);
}

function assertIdentifier(value: string, path: string): void {
  if (value.length > MAX_IDENTIFIER_LENGTH || !IDENTIFIER.test(value)) {
    fail('INVALID_IDENTITY', path, 'Value is not a valid Core identifier', { value });
  }
}

function assertIsoInstant(value: string, path: string): void {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    fail('INVALID_TIMESTAMP', path, 'Expected a canonical ISO-8601 instant', { value });
  }
}

function decimalText(value: string | number, path: string, code: CoreAdapterErrorCode): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(code, path, 'Value must be finite');
    const rendered = String(value);
    if (!DECIMAL.test(rendered)) {
      fail(code, path, 'Exponent notation and ambiguous numeric forms are not supported', {
        value: rendered,
      });
    }
    return rendered;
  }
  if (!DECIMAL.test(value)) {
    fail(code, path, 'Expected an unambiguous base-10 decimal string', { value });
  }
  return value;
}

function gcd(a: bigint, b: bigint): bigint {
  const zero = BigInt(0);
  let left = a < zero ? -a : a;
  let right = b < zero ? -b : b;
  while (right !== zero) {
    const next = left % right;
    left = right;
    right = next;
  }
  return left === zero ? BigInt(1) : left;
}

export function exactRational(value: number, path = '/factor'): Rational {
  const text = decimalText(value, path, 'INVALID_RATIONAL');
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = unsigned.split('.');
  const denominator = BigInt(10) ** BigInt(fraction.length);
  const unsignedNumerator = BigInt(`${whole}${fraction}`);
  const numerator = negative ? -unsignedNumerator : unsignedNumerator;
  const divisor = gcd(numerator, denominator);
  const n = numerator / divisor;
  const d = denominator / divisor;
  const max = BigInt(MAX_RATIONAL_COMPONENT);
  if (n > max || n < -max || d > max) {
    fail('INVALID_RATIONAL', path, 'Exact rational exceeds Core component limits', { value: text });
  }
  return { n: Number(n), d: Number(d) };
}

function supportedCurrency(value: string): CurrencyCode {
  if (!Object.prototype.hasOwnProperty.call(SUPPORTED_CURRENCIES, value)) {
    fail('UNSUPPORTED_CURRENCY', '/merchant/currency', 'Currency is not supported by Core', {
      currency: value,
    });
  }
  return value as CurrencyCode;
}

export function majorToMinor(
  value: string | number,
  currency: CurrencyCode,
  path = '/money',
): number {
  const text = decimalText(value, path, 'INVALID_MONEY');
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = unsigned.split('.');
  const exponent = SUPPORTED_CURRENCIES[currency];
  if (fraction.length > exponent) {
    fail('INVALID_MONEY', path, 'Money has excess fractional precision', {
      value: text,
      currency,
      exponent,
    });
  }
  const paddedFraction = fraction.padEnd(exponent, '0');
  const magnitude = BigInt(`${whole}${paddedFraction}`);
  const minor = negative ? -magnitude : magnitude;
  const max = BigInt(MAX_AMOUNT_MINOR);
  if (minor > max || minor < -max) {
    fail('MONEY_OVERFLOW', path, 'Money exceeds Core minor-unit limits', {
      value: text,
      currency,
    });
  }
  return Number(minor);
}

function pointer(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

function provenance(provenanceValue: FieldProvenance | undefined) {
  if (provenanceValue === undefined) return undefined;
  return {
    source_uri: provenanceValue.sourceUrl,
    ...(provenanceValue.sourceTitle === undefined
      ? {}
      : { source_title: provenanceValue.sourceTitle }),
    ...(provenanceValue.sourceExcerpt === undefined
      ? {}
      : { source_excerpt: provenanceValue.sourceExcerpt }),
    extracted_at: provenanceValue.extractedAt,
    producer:
      provenanceValue.provider === 'firecrawl'
        ? 'firecrawl+openrouter'
        : provenanceValue.provider,
    ...(provenanceValue.contentHash === undefined
      ? {}
      : { content_hash: provenanceValue.contentHash }),
  };
}

function reviewState(
  source: CommerceContract['merchant']['source'],
  field: FieldProvenance | undefined,
): ReviewState | undefined {
  if (field === undefined) return undefined;
  if (field.reviewStatus === 'rejected') return 'rejected';
  if (field.reviewStatus === 'edited') return 'edited';
  if (field.reviewStatus === 'unreviewed') return 'extracted';
  // Curated fixtures are pre-labelled confirmed. That is not merchant action.
  if (source === 'curated_import' && field.provider === 'curated') return 'extracted';
  return 'confirmed';
}

function combineReviewState(left: ReviewState, right: ReviewState): ReviewState {
  if (left === 'rejected' || right === 'rejected') return 'rejected';
  if (left === 'extracted' || right === 'extracted') return 'extracted';
  if (left === 'edited' || right === 'edited') return 'edited';
  return 'confirmed';
}

function fieldSchema(schema: FieldSchema): CoreFieldSchema {
  return {
    key: schema.key,
    label: schema.label,
    type: schema.type,
    ...(schema.required === undefined ? {} : { required: schema.required }),
    ...(schema.options === undefined ? {} : { options: [...schema.options] }),
    ...(schema.unit === undefined ? {} : { unit: schema.unit }),
    ...(schema.help === undefined ? {} : { help: schema.help }),
  };
}

function offeringTypes(contract: CommerceContract): CoreOfferingTypeSchema[] {
  return contract.merchant.offeringTypes.map((schema, index) => {
    assertIdentifier(schema.key, `/offerings/types/${index}/key`);
    for (let fieldIndex = 0; fieldIndex < schema.fields.length; fieldIndex += 1) {
      assertIdentifier(
        schema.fields[fieldIndex]!.key,
        `/offerings/types/${index}/fields/${fieldIndex}/key`,
      );
    }
    return {
      key: schema.key,
      label: schema.label,
      label_singular: schema.labelSingular,
      ...(schema.description === undefined ? {} : { description: schema.description }),
      fields: schema.fields.map(fieldSchema),
      list_columns: [...schema.listColumns],
      ...(schema.relation === undefined
        ? {}
        : {
            relation: {
              field_key: schema.relation.fieldKey,
              target_type: schema.relation.targetType,
            },
          }),
    };
  });
}

function convertOfferingValue(
  value: unknown,
  schema: FieldSchema,
  currency: CurrencyCode,
  path: string,
): OfferingItem['values'][string] {
  switch (schema.type) {
    case 'money':
      if (typeof value !== 'number' && typeof value !== 'string') {
        fail('INVALID_MONEY', path, 'Legacy money must be a number or decimal string');
      }
      return { currency, amount_minor: majorToMinor(value, currency, path) } satisfies Money;
    case 'number':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        fail('UNSUPPORTED_FIELD_VALUE', path, 'Core number offering values must be safe integers');
      }
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') {
        fail('UNSUPPORTED_FIELD_VALUE', path, 'Expected a boolean offering value');
      }
      return value;
    case 'tags':
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
        fail('UNSUPPORTED_FIELD_VALUE', path, 'Expected an array of string tags');
      }
      return [...value] as readonly string[];
    case 'text':
    case 'textarea':
    case 'select':
      if (typeof value !== 'string') {
        fail('UNSUPPORTED_FIELD_VALUE', path, 'Expected a string offering value');
      }
      return value;
    default:
      fail('UNSUPPORTED_FIELD_VALUE', path, 'Unsupported offering value type');
  }
}

function mapOfferings(
  contract: CommerceContract,
  currency: CurrencyCode,
  generatedState: ReviewState,
  currencyState: ReviewState,
): { items: OfferingItem[]; trust: TrustAnnotation[] } {
  const types = new Map(contract.merchant.offeringTypes.map((schema) => [schema.key, schema]));
  const items: OfferingItem[] = [];
  const trust: TrustAnnotation[] = [];

  contract.offerings.forEach((offering: Offering, index) => {
    const itemPath = `/offerings/items/${index}`;
    const schema = types.get(offering.type);
    if (schema === undefined) {
      fail('UNSUPPORTED_FIELD_VALUE', `${itemPath}/type`, 'Offering references an unknown type', {
        type: offering.type,
      });
    }
    assertIdentifier(offering.id, `${itemPath}/id`);
    const fields = new Map(schema.fields.map((field) => [field.key, field]));
    const values: Record<string, OfferingItem['values'][string]> = {};
    for (const [key, value] of Object.entries(offering.values)) {
      const valuePath = `${itemPath}/values/${pointer(key)}`;
      const field = fields.get(key);
      if (field === undefined) {
        fail('UNSUPPORTED_FIELD_VALUE', valuePath, 'Offering value is not declared by its schema');
      }
      values[key] = convertOfferingValue(value, field, currency, valuePath);
      const source = offering.provenance?.[key];
      let state = reviewState(contract.merchant.source, source);
      // Import-pipeline offerings should never gain authority because a field
      // provenance entry was accidentally omitted.
      if (state === undefined && offering.provenance !== undefined) state = 'extracted';
      if (field.type === 'money') {
        state = combineReviewState(state ?? 'confirmed', currencyState);
      }
      if (state !== undefined) {
        trust.push({
          path: valuePath,
          state,
          ...(provenance(source) === undefined ? {} : { provenance: provenance(source) }),
        });
      }
    }
    items.push({
      id: offering.id,
      type: offering.type,
      active: offering.status === 'active',
      values,
    });
    for (const leaf of ['id', 'type', 'active'] as const) {
      trust.push({ path: `${itemPath}/${leaf}`, state: generatedState });
    }
  });
  return { items, trust };
}

function flowInput(variable: FlowVariable, index: number): InputDefinition {
  const path = `/inputs/${index}`;
  assertIdentifier(variable.key, `${path}/key`);
  if (variable.type === 'number') {
    for (const [name, value] of [
      ['min', variable.min],
      ['max', variable.max],
      ['default', variable.default],
    ] as const) {
      if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value))) {
        fail('UNSUPPORTED_INPUT', `${path}/${name}`, 'Numeric Core inputs must be safe integers');
      }
    }
    return {
      key: variable.key,
      label: variable.label,
      type: 'integer',
      ...(variable.required === undefined ? {} : { required: variable.required }),
      ...(variable.min === undefined ? {} : { min: variable.min }),
      ...(variable.max === undefined ? {} : { max: variable.max }),
      ...(variable.default === undefined ? {} : { default: variable.default as number }),
      prompt: variable.question,
    };
  }
  if (variable.type === 'select') {
    if (variable.options === undefined || variable.options.length === 0) {
      fail('UNSUPPORTED_INPUT', `${path}/options`, 'Select input requires explicit options');
    }
    return {
      key: variable.key,
      label: variable.label,
      type: 'select',
      ...(variable.required === undefined ? {} : { required: variable.required }),
      options: [...variable.options],
      ...(variable.default === undefined ? {} : { default: variable.default as string }),
      prompt: variable.question,
    };
  }
  return {
    key: variable.key,
    label: variable.label,
    type: 'boolean',
    ...(variable.required === undefined ? {} : { required: variable.required }),
    ...(variable.default === undefined ? {} : { default: variable.default as boolean }),
    prompt: variable.question,
  };
}

function fieldForSlot(contract: CommerceContract, slot: OfferSlot, key: string, path: string): FieldSchema {
  const type = contract.merchant.offeringTypes.find((entry) => entry.key === slot.offeringType);
  if (type === undefined) {
    fail('UNSUPPORTED_PRICING', path, 'Slot references an unknown offering type');
  }
  const field = type.fields.find((entry) => entry.key === key);
  if (field === undefined) {
    fail('UNSUPPORTED_PRICING', path, 'Slot references an unknown offering field');
  }
  return field;
}

function assertExactFilter(
  contract: CommerceContract,
  slot: OfferSlot,
  filter: SlotFilter,
  variables: Map<string, FlowVariable>,
  path: string,
): void {
  const field = fieldForSlot(contract, slot, filter.field, `${path}/field`);
  if (filter.op === 'includes') {
    fail('UNSUPPORTED_FILTER', `${path}/op`, 'Legacy includes is case-insensitive but Core includes is exact');
  }
  const hasValue = filter.value !== undefined;
  const hasInput = filter.valueFrom !== undefined;
  if (hasValue === hasInput) {
    fail('UNSUPPORTED_FILTER', path, 'Filter must have exactly one literal or input source');
  }
  if (field.type === 'money') {
    fail('UNSUPPORTED_FILTER', path, 'Legacy major-unit money filters cannot map to Core minor units');
  }
  if (filter.op === 'lte' || filter.op === 'gte') {
    if (field.type !== 'number') {
      fail('UNSUPPORTED_FILTER', path, 'Ordered comparisons require an integer offering field');
    }
    const input = filter.valueFrom === undefined ? undefined : variables.get(filter.valueFrom);
    const compared = filter.valueFrom === undefined ? filter.value : input?.default;
    if (filter.valueFrom !== undefined && input?.type !== 'number') {
      fail('UNSUPPORTED_FILTER', path, 'Ordered comparison input must be an integer');
    }
    if (filter.valueFrom === undefined && !Number.isSafeInteger(compared)) {
      fail('UNSUPPORTED_FILTER', path, 'Ordered comparison literal must be a safe integer');
    }
  }
  if (filter.valueFrom !== undefined && !variables.has(filter.valueFrom)) {
    fail('UNSUPPORTED_FILTER', `${path}/valueFrom`, 'Filter references an unknown flow variable');
  }
}

function selectionForSlot(contract: CommerceContract, slot: OfferSlot, path: string): PricingRule['selection'] {
  if (slot.keywordBoost === true) {
    fail('UNSUPPORTED_SELECTION', `${path}/keywordBoost`, 'keywordBoost has no exact Core equivalent');
  }
  const prefer = slot.prefer ?? [];
  if (prefer.length === 1) {
    const preferred = prefer[0]!;
    if (
      preferred.direction === 'asc' &&
      slot.price !== undefined &&
      preferred.field === slot.price.field
    ) {
      return 'lowest_amount';
    }
    fail('UNSUPPORTED_SELECTION', `${path}/prefer`, 'Only ascending selection by the base money field is representable');
  }
  if (prefer.length > 1) {
    fail('UNSUPPORTED_SELECTION', `${path}/prefer`, 'Multi-field ranking has no exact Core equivalent');
  }
  const active = contract.offerings.filter(
    (offering) => offering.type === slot.offeringType && offering.status === 'active',
  );
  if (active.length > 1) {
    fail('UNSUPPORTED_SELECTION', path, 'Legacy first-match selection is ambiguous in Core');
  }
  return 'sole_match';
}

function mapFlow(
  contract: CommerceContract,
  flow: PilotFlow,
): { inputs: InputDefinition[]; pricing: PricingRule[]; rules: Rule[] } {
  if (flow.budgetVariable !== undefined) {
    fail('UNSUPPORTED_FLOW_SEMANTICS', '/flow/budgetVariable', 'Legacy budget behaviour is not represented in Core');
  }
  const variables = new Map(flow.variables.map((variable) => [variable.key, variable]));
  const inputs = flow.variables.map(flowInput);
  const pricing: PricingRule[] = [];
  const rules: Rule[] = [];

  flow.slots.forEach((slot, index) => {
    const path = `/flow/slots/${index}`;
    assertIdentifier(slot.key, `${path}/key`);
    if (slot.price === undefined) {
      fail('UNSUPPORTED_PRICING', `${path}/price`, 'Every PR4 slot must have explicit Core-representable pricing');
    }
    const baseField = fieldForSlot(contract, slot, slot.price.field, `${path}/price/field`);
    if (baseField.type !== 'money') {
      fail('UNSUPPORTED_PRICING', `${path}/price/field`, 'Pricing base field must be money');
    }
    const quantities = slot.price.multiplyBy ?? [];
    for (const quantity of quantities) {
      if (variables.get(quantity)?.type !== 'number') {
        fail('UNSUPPORTED_PRICING', `${path}/price/multiplyBy`, 'Pricing quantities must reference integer inputs', {
          input: quantity,
        });
      }
    }
    if (slot.price.factorWhen !== undefined && variables.get(slot.price.factorWhen.variable)?.type !== 'boolean') {
      fail('UNSUPPORTED_PRICING', `${path}/price/factorWhen`, 'Conditional factor must reference a boolean input');
    }
    pricing.push({
      id: `price:${flow.key}:${slot.key}`,
      offering_type: slot.offeringType,
      base_field: slot.price.field,
      ...(quantities.length === 0 ? {} : { quantity_inputs: [...quantities] }),
      ...(slot.price.factor === undefined
        ? {}
        : { factor: exactRational(slot.price.factor, `${path}/price/factor`) }),
      ...(slot.price.factorWhen === undefined
        ? {}
        : {
            conditional_factors: [
              {
                input: slot.price.factorWhen.variable,
                factor: exactRational(slot.price.factorWhen.factor, `${path}/price/factorWhen/factor`),
              },
            ],
          }),
      selection: selectionForSlot(contract, slot, path),
      ...(slot.price.unitNote === undefined ? {} : { unit_note: slot.price.unitNote }),
    });

    if (slot.required === true) {
      rules.push({
        id: `rule:${flow.key}:${slot.key}:required`,
        type: 'require_offering',
        offering_type: slot.offeringType,
      });
    }
    if (slot.enabledBy !== undefined) {
      if (variables.get(slot.enabledBy)?.type !== 'boolean') {
        fail('UNSUPPORTED_FILTER', `${path}/enabledBy`, 'Slot gate must reference a boolean input');
      }
      rules.push({
        id: `rule:${flow.key}:${slot.key}:enabled`,
        type: 'enable_when',
        offering_type: slot.offeringType,
        input: slot.enabledBy,
      });
    }
    for (let filterIndex = 0; filterIndex < (slot.filters ?? []).length; filterIndex += 1) {
      const filter = slot.filters![filterIndex]!;
      const filterPath = `${path}/filters/${filterIndex}`;
      assertExactFilter(contract, slot, filter, variables, filterPath);
      rules.push({
        id: `rule:${flow.key}:${slot.key}:filter:${filterIndex}`,
        type: 'filter_offerings',
        offering_type: slot.offeringType,
        field: filter.field,
        op: filter.op,
        ...(filter.valueFrom === undefined ? { value: filter.value! } : { input: filter.valueFrom }),
      });
    }
    if (slot.filterByVariable !== undefined) {
      const filter = slot.filterByVariable;
      const field = fieldForSlot(contract, slot, filter.field, `${path}/filterByVariable/field`);
      const variable = variables.get(filter.variable);
      if (variable === undefined || field.type === 'money' || field.type === 'tags') {
        fail('UNSUPPORTED_FILTER', `${path}/filterByVariable`, 'Variable equality filter is not exactly representable');
      }
      if (
        (field.type === 'number' && variable.type !== 'number') ||
        (field.type === 'boolean' && variable.type !== 'boolean') ||
        ((field.type === 'text' || field.type === 'textarea' || field.type === 'select') &&
          variable.type !== 'select')
      ) {
        fail('UNSUPPORTED_FILTER', `${path}/filterByVariable`, 'Variable and offering field types do not match');
      }
      rules.push({
        id: `rule:${flow.key}:${slot.key}:variable`,
        type: 'filter_offerings',
        offering_type: slot.offeringType,
        field: filter.field,
        op: 'eq',
        input: filter.variable,
      });
    }
  });

  return { inputs, pricing, rules };
}

function mapPolicies(contract: CommerceContract, flow: PilotFlow): Policy[] {
  const wanted = new Set((flow.policyCategories ?? []).map((category) => category.toLowerCase()));
  if (wanted.size === 0) return [];
  return contract.offerings
    .filter(
      (offering) =>
        offering.type === 'policies' &&
        offering.status === 'active' &&
        wanted.has(String(offering.values.category ?? '').toLowerCase()),
    )
    .map((offering, index) => {
      const category = offering.values.category;
      const title = offering.values.name;
      const body = offering.values.summary;
      if (typeof category !== 'string' || typeof title !== 'string' || typeof body !== 'string') {
        fail('UNSUPPORTED_FIELD_VALUE', `/policies/${index}`, 'Policy requires string category, name and summary');
      }
      return { id: offering.id, category, title, body };
    });
}

function chooseFlow(contract: CommerceContract, flowKey: string): PilotFlow {
  if (flowKey.length === 0) {
    fail('AMBIGUOUS_FLOW', '/options/flowKey', 'Caller must explicitly identify the intended flow');
  }
  const flows = contract.merchant.flows ?? [];
  const matching = flows.filter((flow) => flow.key === flowKey);
  if (matching.length !== 1) {
    fail(
      matching.length === 0 ? 'FLOW_NOT_FOUND' : 'AMBIGUOUS_FLOW',
      '/merchant/flows',
      matching.length === 0 ? 'Requested flow was not found' : 'Requested flow key is not unique',
      { flowKey, available: flows.map((flow) => flow.key) },
    );
  }
  return matching[0]!;
}

function validateTtl(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('INVALID_CONTRACT', '/quote_ttl/seconds', 'Quote TTL must be a positive safe integer');
  }
}

/**
 * Strict PR4 boundary. It maps raw legacy configuration, never a legacy
 * ResolvedOffer or total, and returns a validated, canonically hashed Core
 * draft. Publication is a separate authority-gated repository operation.
 */
export async function toCommerceContractV0(
  legacyContract: CommerceContract,
  options: CoreAdapterOptions,
): Promise<CommerceContractV0> {
  if (legacyContract.merchantSlug !== legacyContract.merchant.slug) {
    fail('INVALID_IDENTITY', '/merchantSlug', 'Legacy merchant identities disagree');
  }
  assertIdentifier(legacyContract.merchantSlug, '/merchant_id');
  const flow = chooseFlow(legacyContract, options.flowKey);
  assertIdentifier(flow.key, '/flow/key');
  validateTtl(options.quoteTtlSeconds);
  assertIsoInstant(legacyContract.merchant.createdAt, '/created_at');
  assertIsoInstant(legacyContract.updatedAt, '/updated_at');
  if (options.review !== undefined) assertIsoInstant(options.review.reviewed_at, '/review/reviewed_at');

  const currency = supportedCurrency(legacyContract.merchant.currency);
  const generatedState: ReviewState =
    options.review?.generated_projection === 'confirmed' ? 'confirmed' : 'extracted';
  const recordedCurrencyState = reviewState(
    legacyContract.merchant.source,
    legacyContract.merchant.provenance?.currency,
  );
  const currencyState: ReviewState =
    options.review?.currency === 'confirmed' ? 'confirmed' : recordedCurrencyState ?? 'extracted';
  const types = offeringTypes(legacyContract);
  const mappedOfferings = mapOfferings(
    legacyContract,
    currency,
    generatedState,
    currencyState,
  );
  const mappedFlow = mapFlow(legacyContract, flow);
  const policies = mapPolicies(legacyContract, flow);
  const trust: TrustAnnotation[] = [
    { path: '/offerings/types', state: generatedState },
    ...mappedOfferings.trust,
    ...(mappedFlow.inputs.length === 0 ? [] : [{ path: '/inputs', state: generatedState } as const]),
    ...(mappedFlow.pricing.length === 0 ? [] : [{ path: '/pricing', state: generatedState } as const]),
    ...(mappedFlow.rules.length === 0 ? [] : [{ path: '/rules', state: generatedState } as const]),
    ...(policies.length === 0 ? [] : [{ path: '/policies', state: generatedState } as const]),
  ];

  const contractId = coreContractId(legacyContract.merchantSlug, flow.key);
  assertIdentifier(contractId, '/contract_id');
  const metadata: Record<string, string> = {
    merchant_name: legacyContract.merchant.name,
    legacy_source: legacyContract.merchant.source,
    legacy_flow_key: flow.key,
    legacy_flow_label: flow.label,
  };
  for (const [key, value] of [
    ['location', legacyContract.merchant.location],
    ['website', legacyContract.merchant.websiteUrl],
    ['tagline', legacyContract.merchant.tagline],
  ] as const) {
    if (value !== undefined) metadata[key] = value;
  }

  const unhashed: UnhashedContract = {
    schema_version: SCHEMA_ID,
    contract_id: contractId,
    merchant_id: legacyContract.merchantSlug,
    version: legacyContract.version,
    // Even a legacy published contract enters Core as a draft and must pass
    // Core's independent authority gate.
    status: 'draft',
    offerings: { types, items: mappedOfferings.items },
    inputs: mappedFlow.inputs,
    pricing: mappedFlow.pricing,
    rules: mappedFlow.rules,
    policies,
    tax_treatment: { mode: 'not_specified' },
    quote_ttl: { seconds: options.quoteTtlSeconds },
    metadata,
    trust,
    created_at: legacyContract.merchant.createdAt,
    updated_at: legacyContract.updatedAt,
  };
  const hashed = await withContractHash(unhashed);
  const validated = validateContract(hashed);
  if (!validated.ok) {
    fail('INVALID_CONTRACT', '/', 'Adapted contract failed Core validation', {
      issues: validated.issues,
    });
  }
  return validated.value;
}
