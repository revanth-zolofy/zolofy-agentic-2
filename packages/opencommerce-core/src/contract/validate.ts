/**
 * Contract validation.
 *
 * Runs in two stages:
 *   1. structural scan — bounds and hostile-shape rejection, applied to the
 *      raw document before any field is interpreted;
 *   2. semantic validation — schema conformance, reference integrity, and
 *      commercial-value rules (integers only, supported currencies).
 *
 * Every issue found is reported, not just the first.
 */

import { commercialLeafPaths, isPathWithin } from '../canonical/commercial-content.ts';
import {
  ContractValidationError,
  err,
  issue,
  ok,
  type Result,
  type ValidationIssue,
} from '../errors.ts';
import { isContractHash, verifyContractHash } from '../hash/contract-hash.ts';
import { isSupportedCurrency } from '../money/currency.ts';
import { MAX_AMOUNT_MINOR, isValidMinorAmount } from '../money/amount.ts';
import { isRational } from '../money/rational.ts';
import type { Hasher } from '../ports/hasher.ts';
import { SCHEMA_ID } from '../schema-id.ts';
import { LIMITS, isForbiddenKey, isIsoInstant, isValidIdentifier } from './limits.ts';
import { isReviewState } from './trust.ts';
import type {
  CommerceContractV0,
  ComparisonOp,
  ContractStatus,
  FieldSchema,
  FieldType,
  InputDefinition,
  InputType,
  OfferingTypeSchema,
  RuleType,
  SelectionStrategy,
  TaxMode,
} from './types.ts';

const TOP_LEVEL_FIELDS = [
  'schema_version',
  'contract_id',
  'merchant_id',
  'version',
  'status',
  'contract_hash',
  'offerings',
  'inputs',
  'pricing',
  'rules',
  'policies',
  'tax_treatment',
  'quote_ttl',
  'metadata',
  'trust',
  'created_at',
  'updated_at',
] as const;

const FIELD_TYPES: readonly FieldType[] = ['text', 'textarea', 'number', 'money', 'select', 'boolean', 'tags'];
const INPUT_TYPES: readonly InputType[] = ['integer', 'select', 'boolean', 'text'];
const COMPARISON_OPS: readonly ComparisonOp[] = ['lte', 'gte', 'eq', 'includes'];
const SELECTION_STRATEGIES: readonly SelectionStrategy[] = ['sole_match', 'lowest_amount'];
const RULE_TYPES: readonly RuleType[] = ['filter_offerings', 'require_offering', 'enable_when'];
const TAX_MODES: readonly TaxMode[] = ['tax_exclusive', 'tax_inclusive', 'not_specified'];
const STATUSES: readonly ContractStatus[] = ['draft', 'published', 'archived'];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* ── stage 1: structural scan ── */

export function structuralScan(document: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let nodes = 0;

  const visit = (value: unknown, path: string, depth: number): void => {
    nodes += 1;
    if (nodes > LIMITS.MAX_TOTAL_NODES) {
      issues.push(issue('NODE_LIMIT', path, `Document exceeds ${LIMITS.MAX_TOTAL_NODES} nodes`));
      return;
    }
    if (depth > LIMITS.MAX_DEPTH) {
      issues.push(issue('DEPTH_LIMIT', path, `Nesting exceeds ${LIMITS.MAX_DEPTH}`));
      return;
    }

    if (typeof value === 'string') {
      if (value.length > LIMITS.MAX_STRING_LENGTH) {
        issues.push(
          issue('STRING_LIMIT', path, `String exceeds ${LIMITS.MAX_STRING_LENGTH} characters`),
        );
      }
      return;
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        issues.push(issue('NON_CANONICAL_VALUE', path, 'NaN and Infinity are not permitted'));
      } else if (!Number.isInteger(value)) {
        issues.push(
          issue('NON_INTEGER_NUMBER', path, `Only integers are permitted (got ${value})`),
        );
      } else if (!Number.isSafeInteger(value)) {
        issues.push(issue('NUMBER_OUT_OF_RANGE', path, 'Integer exceeds the safe integer range'));
      }
      return;
    }

    if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
      issues.push(issue('UNEXPECTED_TYPE', path, `Value of type ${typeof value} is not permitted`));
      return;
    }

    if (Array.isArray(value)) {
      if (value.length > LIMITS.MAX_ARRAY_LENGTH) {
        issues.push(
          issue('ARRAY_LIMIT', path, `Array exceeds ${LIMITS.MAX_ARRAY_LENGTH} elements`),
        );
        return;
      }
      for (let index = 0; index < value.length; index += 1) {
        visit(value[index], `${path}/${index}`, depth + 1);
      }
      return;
    }

    if (isPlainObject(value)) {
      // Own properties only; inherited keys are never consulted.
      for (const key of Object.getOwnPropertyNames(value)) {
        if (isForbiddenKey(key)) {
          issues.push(issue('FORBIDDEN_KEY', `${path}/${key}`, `Key "${key}" is not permitted`));
          continue;
        }
        if (key.length > LIMITS.MAX_KEY_LENGTH) {
          issues.push(
            issue('KEY_LIMIT', `${path}/${key}`, `Key exceeds ${LIMITS.MAX_KEY_LENGTH} characters`),
          );
          continue;
        }
        visit(value[key], `${path}/${key}`, depth + 1);
      }
    }
  };

  visit(document, '', 0);
  return issues;
}

/* ── stage 2: semantic validation ── */

type Ctx = {
  issues: ValidationIssue[];
  typesByKey: Map<string, OfferingTypeSchema>;
  inputsByKey: Map<string, InputDefinition>;
};

function push(ctx: Ctx, code: ValidationIssue['code'], path: string, message: string): void {
  ctx.issues.push(issue(code, path, message));
}

function requireString(ctx: Ctx, value: unknown, path: string, label: string): value is string {
  if (typeof value !== 'string' || value.length === 0) {
    push(ctx, 'UNEXPECTED_TYPE', path, `${label} must be a non-empty string`);
    return false;
  }
  return true;
}

function requireIdentifier(ctx: Ctx, value: unknown, path: string, label: string): boolean {
  if (!isValidIdentifier(value)) {
    push(
      ctx,
      'UNEXPECTED_TYPE',
      path,
      `${label} must match [A-Za-z0-9][A-Za-z0-9._:-]* and be at most ${LIMITS.MAX_ID_LENGTH} characters`,
    );
    return false;
  }
  return true;
}

function requireArray(ctx: Ctx, value: unknown, path: string, label: string): value is unknown[] {
  if (!Array.isArray(value)) {
    push(ctx, 'UNEXPECTED_TYPE', path, `${label} must be an array`);
    return false;
  }
  return true;
}

function checkUniqueIds(ctx: Ctx, ids: string[], basePath: string, label: string): void {
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    if (seen.has(id)) {
      push(ctx, 'DUPLICATE_ID', `${basePath}/${index}`, `Duplicate ${label}: ${id}`);
    }
    seen.add(id);
  });
}

function validateFieldSchema(ctx: Ctx, field: unknown, path: string): FieldSchema | null {
  if (!isPlainObject(field)) {
    push(ctx, 'UNEXPECTED_TYPE', path, 'Field schema must be an object');
    return null;
  }
  const okKey = requireIdentifier(ctx, field.key, `${path}/key`, 'Field key');
  requireString(ctx, field.label, `${path}/label`, 'Field label');
  const type = field.type;
  if (typeof type !== 'string' || !FIELD_TYPES.includes(type as FieldType)) {
    push(ctx, 'UNEXPECTED_TYPE', `${path}/type`, `Field type must be one of ${FIELD_TYPES.join(', ')}`);
    return null;
  }
  if (type === 'select') {
    if (!requireArray(ctx, field.options, `${path}/options`, 'Select options')) return null;
    if ((field.options as unknown[]).length === 0) {
      push(ctx, 'MISSING_FIELD', `${path}/options`, 'Select fields require at least one option');
    }
    (field.options as unknown[]).forEach((option, index) => {
      if (typeof option !== 'string') {
        push(ctx, 'UNEXPECTED_TYPE', `${path}/options/${index}`, 'Option must be a string');
      }
    });
  }
  if (!okKey) return null;
  return field as unknown as FieldSchema;
}

function validateOfferings(ctx: Ctx, offerings: unknown, path: string): void {
  if (!isPlainObject(offerings)) {
    push(ctx, 'UNEXPECTED_TYPE', path, 'offerings must be an object with `types` and `items`');
    return;
  }

  /* types */
  if (requireArray(ctx, offerings.types, `${path}/types`, 'offerings.types')) {
    const typeKeys: string[] = [];
    (offerings.types as unknown[]).forEach((entry, index) => {
      const entryPath = `${path}/types/${index}`;
      if (!isPlainObject(entry)) {
        push(ctx, 'UNEXPECTED_TYPE', entryPath, 'Offering type must be an object');
        return;
      }
      if (requireIdentifier(ctx, entry.key, `${entryPath}/key`, 'Offering type key')) {
        typeKeys.push(entry.key as string);
      }
      requireString(ctx, entry.label, `${entryPath}/label`, 'label');
      requireString(ctx, entry.label_singular, `${entryPath}/label_singular`, 'label_singular');

      const fields: FieldSchema[] = [];
      if (requireArray(ctx, entry.fields, `${entryPath}/fields`, 'fields')) {
        (entry.fields as unknown[]).forEach((field, fieldIndex) => {
          const validated = validateFieldSchema(ctx, field, `${entryPath}/fields/${fieldIndex}`);
          if (validated) fields.push(validated);
        });
        checkUniqueIds(ctx, fields.map((f) => f.key), `${entryPath}/fields`, 'field key');
      }

      if (requireArray(ctx, entry.list_columns, `${entryPath}/list_columns`, 'list_columns')) {
        (entry.list_columns as unknown[]).forEach((column, columnIndex) => {
          if (typeof column !== 'string' || !fields.some((f) => f.key === column)) {
            push(
              ctx,
              'UNKNOWN_REFERENCE',
              `${entryPath}/list_columns/${columnIndex}`,
              `list_columns references unknown field "${String(column)}"`,
            );
          }
        });
      }

      if (entry.relation !== undefined) {
        const relationPath = `${entryPath}/relation`;
        if (!isPlainObject(entry.relation)) {
          push(ctx, 'UNEXPECTED_TYPE', relationPath, 'relation must be an object');
        } else {
          const fieldKey = entry.relation.field_key;
          if (typeof fieldKey !== 'string' || !fields.some((f) => f.key === fieldKey)) {
            push(
              ctx,
              'UNKNOWN_REFERENCE',
              `${relationPath}/field_key`,
              `relation.field_key references unknown field "${String(fieldKey)}"`,
            );
          }
        }
      }

      if (isValidIdentifier(entry.key)) {
        ctx.typesByKey.set(entry.key, entry as unknown as OfferingTypeSchema);
      }
    });
    checkUniqueIds(ctx, typeKeys, `${path}/types`, 'offering type key');

    // relation targets resolved after all types are known
    (offerings.types as unknown[]).forEach((entry, index) => {
      if (!isPlainObject(entry) || !isPlainObject(entry.relation)) return;
      const target = entry.relation.target_type;
      if (typeof target !== 'string' || !ctx.typesByKey.has(target)) {
        push(
          ctx,
          'UNKNOWN_REFERENCE',
          `${path}/types/${index}/relation/target_type`,
          `relation.target_type references unknown offering type "${String(target)}"`,
        );
      }
    });
  }

  /* items */
  if (!requireArray(ctx, offerings.items, `${path}/items`, 'offerings.items')) return;
  const itemIds: string[] = [];
  (offerings.items as unknown[]).forEach((item, index) => {
    const itemPath = `${path}/items/${index}`;
    if (!isPlainObject(item)) {
      push(ctx, 'UNEXPECTED_TYPE', itemPath, 'Offering item must be an object');
      return;
    }
    if (requireIdentifier(ctx, item.id, `${itemPath}/id`, 'Offering id')) {
      itemIds.push(item.id as string);
    }
    if (typeof item.active !== 'boolean') {
      push(ctx, 'UNEXPECTED_TYPE', `${itemPath}/active`, 'active must be a boolean');
    }

    const typeKey = item.type;
    const schema = typeof typeKey === 'string' ? ctx.typesByKey.get(typeKey) : undefined;
    if (!schema) {
      push(
        ctx,
        'UNKNOWN_REFERENCE',
        `${itemPath}/type`,
        `Offering references unknown type "${String(typeKey)}"`,
      );
      return;
    }

    if (!isPlainObject(item.values)) {
      push(ctx, 'UNEXPECTED_TYPE', `${itemPath}/values`, 'values must be an object');
      return;
    }

    const values = item.values;
    for (const key of Object.keys(values)) {
      const field = schema.fields.find((f) => f.key === key);
      if (!field) {
        push(
          ctx,
          'UNKNOWN_FIELD',
          `${itemPath}/values/${key}`,
          `Field "${key}" is not declared on offering type "${schema.key}"`,
        );
        continue;
      }
      validateOfferingValue(ctx, values[key], field, `${itemPath}/values/${key}`);
    }

    for (const field of schema.fields) {
      if (field.required === true && values[field.key] === undefined) {
        push(ctx, 'MISSING_FIELD', `${itemPath}/values/${field.key}`, `"${field.key}" is required`);
      }
    }
  });
  checkUniqueIds(ctx, itemIds, `${path}/items`, 'offering id');
}

function validateOfferingValue(ctx: Ctx, value: unknown, field: FieldSchema, path: string): void {
  switch (field.type) {
    case 'text':
    case 'textarea':
      if (typeof value !== 'string') {
        push(ctx, 'UNEXPECTED_TYPE', path, `"${field.key}" must be a string`);
      }
      return;
    case 'number':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        push(ctx, 'NON_INTEGER_NUMBER', path, `"${field.key}" must be an integer`);
      }
      return;
    case 'boolean':
      if (typeof value !== 'boolean') {
        push(ctx, 'UNEXPECTED_TYPE', path, `"${field.key}" must be a boolean`);
      }
      return;
    case 'select':
      if (typeof value !== 'string') {
        push(ctx, 'UNEXPECTED_TYPE', path, `"${field.key}" must be a string`);
      } else if (field.options && !field.options.includes(value)) {
        push(ctx, 'UNKNOWN_REFERENCE', path, `"${value}" is not an allowed option`);
      }
      return;
    case 'tags':
      if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
        push(ctx, 'UNEXPECTED_TYPE', path, `"${field.key}" must be an array of strings`);
      }
      return;
    case 'money': {
      if (!isPlainObject(value)) {
        push(ctx, 'UNEXPECTED_TYPE', path, `"${field.key}" must be { currency, amount_minor }`);
        return;
      }
      if (!isSupportedCurrency(value.currency)) {
        push(ctx, 'UNSUPPORTED_CURRENCY', `${path}/currency`, `Unsupported currency "${String(value.currency)}"`);
      }
      if (typeof value.amount_minor !== 'number' || !Number.isInteger(value.amount_minor)) {
        push(ctx, 'NON_INTEGER_NUMBER', `${path}/amount_minor`, 'amount_minor must be an integer in minor units');
      } else if (!isValidMinorAmount(value.amount_minor)) {
        push(
          ctx,
          'AMOUNT_OVERFLOW',
          `${path}/amount_minor`,
          `amount_minor exceeds MAX_AMOUNT_MINOR (${MAX_AMOUNT_MINOR})`,
        );
      }
      for (const key of Object.keys(value)) {
        if (key !== 'currency' && key !== 'amount_minor') {
          push(ctx, 'UNKNOWN_FIELD', `${path}/${key}`, 'Money admits only currency and amount_minor');
        }
      }
      return;
    }
    default:
      return;
  }
}

function validateInputs(ctx: Ctx, inputs: unknown, path: string): void {
  if (!requireArray(ctx, inputs, path, 'inputs')) return;
  const keys: string[] = [];
  (inputs as unknown[]).forEach((entry, index) => {
    const entryPath = `${path}/${index}`;
    if (!isPlainObject(entry)) {
      push(ctx, 'UNEXPECTED_TYPE', entryPath, 'Input must be an object');
      return;
    }
    if (requireIdentifier(ctx, entry.key, `${entryPath}/key`, 'Input key')) {
      keys.push(entry.key as string);
    }
    requireString(ctx, entry.label, `${entryPath}/label`, 'label');

    const type = entry.type;
    if (typeof type !== 'string' || !INPUT_TYPES.includes(type as InputType)) {
      push(ctx, 'UNEXPECTED_TYPE', `${entryPath}/type`, `Input type must be one of ${INPUT_TYPES.join(', ')}`);
      return;
    }
    if (type === 'integer') {
      for (const bound of ['min', 'max'] as const) {
        const value = entry[bound];
        if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value))) {
          push(ctx, 'NON_INTEGER_NUMBER', `${entryPath}/${bound}`, `${bound} must be an integer`);
        }
      }
      const min = entry.min;
      const max = entry.max;
      if (typeof min === 'number' && typeof max === 'number' && min > max) {
        push(ctx, 'NUMBER_OUT_OF_RANGE', `${entryPath}/min`, 'min must not exceed max');
      }
    }
    if (type === 'select') {
      if (!requireArray(ctx, entry.options, `${entryPath}/options`, 'options')) return;
      if ((entry.options as unknown[]).length === 0) {
        push(ctx, 'MISSING_FIELD', `${entryPath}/options`, 'Select inputs require at least one option');
      }
    }
    if (isValidIdentifier(entry.key)) {
      ctx.inputsByKey.set(entry.key, entry as unknown as InputDefinition);
    }
  });
  checkUniqueIds(ctx, keys, path, 'input key');
}

function expectInputOfType(ctx: Ctx, key: unknown, type: InputType, path: string): void {
  if (typeof key !== 'string') {
    push(ctx, 'UNEXPECTED_TYPE', path, 'Input reference must be a string');
    return;
  }
  const input = ctx.inputsByKey.get(key);
  if (!input) {
    push(ctx, 'UNKNOWN_REFERENCE', path, `References unknown input "${key}"`);
    return;
  }
  if (input.type !== type) {
    push(ctx, 'UNEXPECTED_TYPE', path, `Input "${key}" must be of type ${type} (is ${input.type})`);
  }
}

function validatePricing(ctx: Ctx, pricing: unknown, path: string): void {
  if (!requireArray(ctx, pricing, path, 'pricing')) return;
  const ids: string[] = [];
  (pricing as unknown[]).forEach((entry, index) => {
    const entryPath = `${path}/${index}`;
    if (!isPlainObject(entry)) {
      push(ctx, 'UNEXPECTED_TYPE', entryPath, 'Pricing rule must be an object');
      return;
    }
    if (requireIdentifier(ctx, entry.id, `${entryPath}/id`, 'Pricing rule id')) {
      ids.push(entry.id as string);
    }

    const schema =
      typeof entry.offering_type === 'string' ? ctx.typesByKey.get(entry.offering_type) : undefined;
    if (!schema) {
      push(
        ctx,
        'UNKNOWN_REFERENCE',
        `${entryPath}/offering_type`,
        `References unknown offering type "${String(entry.offering_type)}"`,
      );
    } else {
      const baseField = schema.fields.find((f) => f.key === entry.base_field);
      if (!baseField) {
        push(
          ctx,
          'UNKNOWN_REFERENCE',
          `${entryPath}/base_field`,
          `References unknown field "${String(entry.base_field)}"`,
        );
      } else if (baseField.type !== 'money') {
        push(
          ctx,
          'UNEXPECTED_TYPE',
          `${entryPath}/base_field`,
          `base_field "${baseField.key}" must be a money field (is ${baseField.type})`,
        );
      }
    }

    if (entry.quantity_inputs !== undefined) {
      if (requireArray(ctx, entry.quantity_inputs, `${entryPath}/quantity_inputs`, 'quantity_inputs')) {
        (entry.quantity_inputs as unknown[]).forEach((key, keyIndex) => {
          expectInputOfType(ctx, key, 'integer', `${entryPath}/quantity_inputs/${keyIndex}`);
        });
      }
    }

    if (
      entry.selection !== undefined &&
      !SELECTION_STRATEGIES.includes(entry.selection as SelectionStrategy)
    ) {
      push(
        ctx,
        'UNEXPECTED_TYPE',
        `${entryPath}/selection`,
        `selection must be one of ${SELECTION_STRATEGIES.join(', ')}`,
      );
    }

    if (entry.factor !== undefined && !isRational(entry.factor)) {
      push(
        ctx,
        'INVALID_RATIONAL',
        `${entryPath}/factor`,
        'factor must be { n, d } with integer n and positive integer d — floats are rejected',
      );
    }

    if (entry.conditional_factors !== undefined) {
      if (
        requireArray(
          ctx,
          entry.conditional_factors,
          `${entryPath}/conditional_factors`,
          'conditional_factors',
        )
      ) {
        (entry.conditional_factors as unknown[]).forEach((conditional, condIndex) => {
          const condPath = `${entryPath}/conditional_factors/${condIndex}`;
          if (!isPlainObject(conditional)) {
            push(ctx, 'UNEXPECTED_TYPE', condPath, 'Conditional factor must be an object');
            return;
          }
          expectInputOfType(ctx, conditional.input, 'boolean', `${condPath}/input`);
          if (!isRational(conditional.factor)) {
            push(ctx, 'INVALID_RATIONAL', `${condPath}/factor`, 'factor must be an integer rational');
          }
        });
      }
    }
  });
  checkUniqueIds(ctx, ids, path, 'pricing rule id');
}

function validateRules(ctx: Ctx, rules: unknown, path: string): void {
  if (!requireArray(ctx, rules, path, 'rules')) return;
  const ids: string[] = [];
  (rules as unknown[]).forEach((entry, index) => {
    const entryPath = `${path}/${index}`;
    if (!isPlainObject(entry)) {
      push(ctx, 'UNEXPECTED_TYPE', entryPath, 'Rule must be an object');
      return;
    }
    if (requireIdentifier(ctx, entry.id, `${entryPath}/id`, 'Rule id')) ids.push(entry.id as string);

    const type = entry.type;
    if (typeof type !== 'string' || !RULE_TYPES.includes(type as RuleType)) {
      push(ctx, 'UNEXPECTED_TYPE', `${entryPath}/type`, `Rule type must be one of ${RULE_TYPES.join(', ')}`);
      return;
    }

    const schema =
      typeof entry.offering_type === 'string' ? ctx.typesByKey.get(entry.offering_type) : undefined;
    if (!schema) {
      push(
        ctx,
        'UNKNOWN_REFERENCE',
        `${entryPath}/offering_type`,
        `References unknown offering type "${String(entry.offering_type)}"`,
      );
    }

    if (type === 'filter_offerings') {
      if (schema && !schema.fields.some((f) => f.key === entry.field)) {
        push(
          ctx,
          'UNKNOWN_REFERENCE',
          `${entryPath}/field`,
          `References unknown field "${String(entry.field)}"`,
        );
      }
      if (typeof entry.op !== 'string' || !COMPARISON_OPS.includes(entry.op as ComparisonOp)) {
        push(ctx, 'UNEXPECTED_TYPE', `${entryPath}/op`, `op must be one of ${COMPARISON_OPS.join(', ')}`);
      }
      const hasValue = entry.value !== undefined;
      const hasInput = entry.input !== undefined;
      if (hasValue === hasInput) {
        push(
          ctx,
          'UNEXPECTED_TYPE',
          entryPath,
          'A filter must compare against exactly one of `value` or `input`',
        );
      }
      if (hasInput && typeof entry.input === 'string' && !ctx.inputsByKey.has(entry.input)) {
        push(ctx, 'UNKNOWN_REFERENCE', `${entryPath}/input`, `References unknown input "${entry.input}"`);
      }
    }

    if (type === 'enable_when') {
      expectInputOfType(ctx, entry.input, 'boolean', `${entryPath}/input`);
    }
  });
  checkUniqueIds(ctx, ids, path, 'rule id');
}

function validatePolicies(ctx: Ctx, policies: unknown, path: string): void {
  if (!requireArray(ctx, policies, path, 'policies')) return;
  const ids: string[] = [];
  (policies as unknown[]).forEach((entry, index) => {
    const entryPath = `${path}/${index}`;
    if (!isPlainObject(entry)) {
      push(ctx, 'UNEXPECTED_TYPE', entryPath, 'Policy must be an object');
      return;
    }
    if (requireIdentifier(ctx, entry.id, `${entryPath}/id`, 'Policy id')) ids.push(entry.id as string);
    requireString(ctx, entry.category, `${entryPath}/category`, 'category');
    requireString(ctx, entry.title, `${entryPath}/title`, 'title');
    requireString(ctx, entry.body, `${entryPath}/body`, 'body');
  });
  checkUniqueIds(ctx, ids, path, 'policy id');
}

function validateTaxTreatment(ctx: Ctx, tax: unknown, path: string): void {
  if (!isPlainObject(tax)) {
    push(ctx, 'UNEXPECTED_TYPE', path, 'tax_treatment must be an object');
    return;
  }
  if (typeof tax.mode !== 'string' || !TAX_MODES.includes(tax.mode as TaxMode)) {
    push(ctx, 'UNEXPECTED_TYPE', `${path}/mode`, `mode must be one of ${TAX_MODES.join(', ')}`);
  }
  if (tax.rate_bps !== undefined) {
    if (typeof tax.rate_bps !== 'number' || !Number.isInteger(tax.rate_bps)) {
      push(ctx, 'NON_INTEGER_NUMBER', `${path}/rate_bps`, 'rate_bps must be integer basis points');
    } else if (tax.rate_bps < 0 || tax.rate_bps > LIMITS.MAX_TAX_RATE_BPS) {
      push(
        ctx,
        'NUMBER_OUT_OF_RANGE',
        `${path}/rate_bps`,
        `rate_bps must be between 0 and ${LIMITS.MAX_TAX_RATE_BPS}`,
      );
    }
  }
}

function validateQuoteTtl(ctx: Ctx, ttl: unknown, path: string): void {
  if (!isPlainObject(ttl)) {
    push(ctx, 'UNEXPECTED_TYPE', path, 'quote_ttl must be an object');
    return;
  }
  const seconds = ttl.seconds;
  if (typeof seconds !== 'number' || !Number.isInteger(seconds)) {
    push(ctx, 'NON_INTEGER_NUMBER', `${path}/seconds`, 'quote_ttl.seconds must be an integer');
    return;
  }
  if (seconds < LIMITS.MIN_QUOTE_TTL_SECONDS || seconds > LIMITS.MAX_QUOTE_TTL_SECONDS) {
    push(
      ctx,
      'NUMBER_OUT_OF_RANGE',
      `${path}/seconds`,
      `quote_ttl.seconds must be between ${LIMITS.MIN_QUOTE_TTL_SECONDS} and ${LIMITS.MAX_QUOTE_TTL_SECONDS}`,
    );
  }
}

function validateMetadata(ctx: Ctx, metadata: unknown, path: string): void {
  if (!isPlainObject(metadata)) {
    push(ctx, 'METADATA_NOT_FLAT', path, 'metadata must be a flat object of string values');
    return;
  }
  const keys = Object.keys(metadata);
  if (keys.length > LIMITS.MAX_METADATA_ENTRIES) {
    push(ctx, 'METADATA_NOT_FLAT', path, `metadata exceeds ${LIMITS.MAX_METADATA_ENTRIES} entries`);
  }
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value !== 'string') {
      push(
        ctx,
        'METADATA_NOT_FLAT',
        `${path}/${key}`,
        'metadata values must be strings — no nested structures, no commercial behaviour',
      );
      continue;
    }
    if (value.length > LIMITS.MAX_METADATA_VALUE_LENGTH) {
      push(
        ctx,
        'STRING_LIMIT',
        `${path}/${key}`,
        `metadata value exceeds ${LIMITS.MAX_METADATA_VALUE_LENGTH} characters`,
      );
    }
  }
}

function validateTrust(ctx: Ctx, trust: unknown, path: string, contract: unknown): void {
  if (!requireArray(ctx, trust, path, 'trust')) return;

  const leaves = isPlainObject(contract)
    ? commercialLeafPaths(contract as never)
    : ([] as string[]);
  const paths: string[] = [];

  (trust as unknown[]).forEach((entry, index) => {
    const entryPath = `${path}/${index}`;
    if (!isPlainObject(entry)) {
      push(ctx, 'UNEXPECTED_TYPE', entryPath, 'Trust annotation must be an object');
      return;
    }
    const annotationPath = entry.path;
    if (typeof annotationPath !== 'string' || !annotationPath.startsWith('/')) {
      push(ctx, 'UNEXPECTED_TYPE', `${entryPath}/path`, 'path must be a JSON-pointer-style string');
    } else {
      paths.push(annotationPath);
      const covers = leaves.some((leaf) => isPathWithin(leaf, annotationPath));
      if (!covers) {
        push(
          ctx,
          'DANGLING_TRUST_PATH',
          `${entryPath}/path`,
          `Trust annotation "${annotationPath}" does not resolve to commercial content`,
        );
      }
    }
    if (!isReviewState(entry.state)) {
      push(
        ctx,
        'UNEXPECTED_TYPE',
        `${entryPath}/state`,
        'state must be extracted | confirmed | edited | rejected',
      );
    }
  });

  checkUniqueIds(ctx, paths, path, 'trust path');
}

/* ── entry points ── */

export function validateContract(input: unknown): Result<CommerceContractV0> {
  const structural = structuralScan(input);
  if (structural.length > 0) return err(structural);

  if (!isPlainObject(input)) {
    return err([issue('NOT_AN_OBJECT', '', 'Contract must be an object')]);
  }

  const ctx: Ctx = { issues: [], typesByKey: new Map(), inputsByKey: new Map() };

  for (const key of Object.keys(input)) {
    if (!(TOP_LEVEL_FIELDS as readonly string[]).includes(key)) {
      push(ctx, 'UNKNOWN_FIELD', `/${key}`, `Unknown top-level field "${key}"`);
    }
  }

  if (input.schema_version !== SCHEMA_ID) {
    push(
      ctx,
      'SCHEMA_VERSION_MISMATCH',
      '/schema_version',
      `Expected "${SCHEMA_ID}", received "${String(input.schema_version)}"`,
    );
  }

  requireIdentifier(ctx, input.contract_id, '/contract_id', 'contract_id');
  requireIdentifier(ctx, input.merchant_id, '/merchant_id', 'merchant_id');

  if (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 1) {
    push(ctx, 'UNEXPECTED_TYPE', '/version', 'version must be a positive integer');
  }
  if (typeof input.status !== 'string' || !STATUSES.includes(input.status as ContractStatus)) {
    push(ctx, 'UNEXPECTED_TYPE', '/status', `status must be one of ${STATUSES.join(', ')}`);
  }
  if (!isContractHash(input.contract_hash)) {
    push(
      ctx,
      'INVALID_HASH_FORMAT',
      '/contract_hash',
      'contract_hash must match sha256:<64 lowercase hex characters>',
    );
  }
  if (!isIsoInstant(input.created_at)) {
    push(ctx, 'UNEXPECTED_TYPE', '/created_at', 'created_at must be an ISO-8601 instant');
  }
  if (input.updated_at !== undefined && !isIsoInstant(input.updated_at)) {
    push(ctx, 'UNEXPECTED_TYPE', '/updated_at', 'updated_at must be an ISO-8601 instant');
  }

  // Order matters: types and inputs populate the reference tables.
  validateOfferings(ctx, input.offerings, '/offerings');
  validateInputs(ctx, input.inputs, '/inputs');
  validatePricing(ctx, input.pricing, '/pricing');
  validateRules(ctx, input.rules, '/rules');
  validatePolicies(ctx, input.policies, '/policies');
  validateTaxTreatment(ctx, input.tax_treatment, '/tax_treatment');
  validateQuoteTtl(ctx, input.quote_ttl, '/quote_ttl');
  validateMetadata(ctx, input.metadata, '/metadata');
  validateTrust(ctx, input.trust, '/trust', input);

  if (ctx.issues.length > 0) return err(ctx.issues);
  return ok(input as unknown as CommerceContractV0);
}

export function assertValidContract(input: unknown): CommerceContractV0 {
  const result = validateContract(input);
  if (!result.ok) throw new ContractValidationError(result.issues);
  return result.value;
}

/**
 * Full load path for stored or imported contracts:
 * validate structure -> recompute hash -> reject mismatch.
 */
export async function loadContract(
  input: unknown,
  hasher?: Hasher,
): Promise<Result<CommerceContractV0>> {
  const validated = validateContract(input);
  if (!validated.ok) return validated;
  const verified = await verifyContractHash(validated.value, hasher);
  if (!verified.ok) return err(verified.issues);
  return ok(validated.value);
}

/**
 * Tenant guard. Callers that resolve a contract by id must prove it belongs
 * to the merchant they are acting for.
 */
export function assertMerchantScope(merchantId: string, contract: CommerceContractV0): void {
  if (contract.merchant_id !== merchantId) {
    throw new ContractValidationError([
      issue(
        'MERCHANT_SCOPE_MISMATCH',
        '/merchant_id',
        `Contract belongs to "${contract.merchant_id}", not "${merchantId}"`,
      ),
    ]);
  }
}
