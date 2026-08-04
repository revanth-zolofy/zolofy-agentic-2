/* ------------------------------------------------------------------ */
/*  Structured extraction (server-only).                               */
/*                                                                     */
/*  Selects ONE fixed vertical template and populates it from scraped  */
/*  pages via a schema-constrained Claude call. Never generates        */
/*  schemas or UI from pages. Never infers live availability —         */
/*  every price/schedule/availability value is flagged for review.     */
/* ------------------------------------------------------------------ */

import type {
  FieldProvenance, FieldSchema, ImportResult, Offering, OfferingValues, ProvenanceMap,
} from '../../../../opencommerce/_lib/types';
import { fieldRequiresReview, hexId, slugify } from '../../../../opencommerce/_lib/types';
import { buildFlows, templateByKey, VERTICAL_TEMPLATES } from '../../../../opencommerce/_lib/templates';
import type { ImportJob, PageResult } from './jobs';
import { getExtractionProvider } from './extraction-provider';
import { ImportError } from './security';

const MAX_CHARS_PER_PAGE = 12_000;
const EXCERPT_MAX = 240;

/* ── model call ── */

type FieldEntry = {
  key: string;
  value: string;
  sourceUrl: string;
  excerpt: string;
  confidence: 'high' | 'medium' | 'low';
};

type ExtractionOutput = {
  template: string;
  merchant: { fields: FieldEntry[] };
  offerings: { type: string; fields: FieldEntry[] }[];
};

const FIELD_ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    key: { type: 'string' },
    value: { type: 'string' },
    sourceUrl: { type: 'string' },
    excerpt: { type: 'string', description: 'Short verbatim quote (<=200 chars) from the source page supporting this value. Empty string if none.' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: ['key', 'value', 'sourceUrl', 'excerpt', 'confidence'],
  additionalProperties: false,
} as const;

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    template: { type: 'string', enum: VERTICAL_TEMPLATES.map((t) => t.key) },
    merchant: {
      type: 'object',
      properties: { fields: { type: 'array', items: FIELD_ENTRY_SCHEMA } },
      required: ['fields'],
      additionalProperties: false,
    },
    offerings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          fields: { type: 'array', items: FIELD_ENTRY_SCHEMA },
        },
        required: ['type', 'fields'],
        additionalProperties: false,
      },
    },
  },
  required: ['template', 'merchant', 'offerings'],
  additionalProperties: false,
} as const;

function templateCatalog(): string {
  return VERTICAL_TEMPLATES.map((t) => {
    const types = t.offeringTypes.map((ot) => {
      const fields = ot.fields.map((f) => `${f.key} (${f.type}${f.options ? `: ${f.options.join('|')}` : ''})`).join(', ');
      return `  - type "${ot.key}" (${ot.label}): fields ${fields}`;
    }).join('\n');
    return `template "${t.key}" — ${t.description}\n${types}`;
  }).join('\n\n');
}

const SYSTEM_PROMPT = `You extract structured commerce data from scraped merchant web pages for a draft commerce contract that the merchant will review before anything is published.

Rules:
- Choose exactly one template from the catalog that best fits the merchant.
- Only use field keys defined by the chosen template. Skip fields you cannot support with page content.
- Merchant-level field keys: name, tagline, location, currency (ISO 4217 code, e.g. USD).
- Every field entry must cite the sourceUrl of the page it came from (one of the provided pages) and a short verbatim excerpt.
- Prices, rates, fees and schedules found on pages are ESTIMATES from public marketing content — never treat them as live or guaranteed. Set their confidence to at most "medium".
- NEVER invent availability, inventory, or dates. Do not output any field claiming something is currently available or bookable.
- Numbers as plain digits (no currency symbols). Booleans as "true"/"false". Tag lists comma-separated.
- For relation fields (e.g. a room's "property"), output the related item's NAME exactly as extracted.
- Do not fabricate offerings; extract only what the pages support. Deduplicate.`;

/* ── local re-validation of the model payload (never trust remote output) ── */

const CONFIDENCE_VALUES = ['high', 'medium', 'low'];

function isFieldEntry(x: unknown): x is FieldEntry {
  if (!x || typeof x !== 'object') return false;
  const e = x as Record<string, unknown>;
  return typeof e.key === 'string' && typeof e.value === 'string' &&
    typeof e.sourceUrl === 'string' && typeof e.excerpt === 'string' &&
    typeof e.confidence === 'string' && CONFIDENCE_VALUES.includes(e.confidence);
}

/** Validates the provider payload against the extraction schema shape.
 *  Throws ImportError(502) so a malformed payload fails the request safely
 *  instead of flowing into the draft contract. */
export function validateExtraction(raw: unknown): ExtractionOutput {
  const fail = (why: string): never => {
    throw new ImportError(502, 'extractor_invalid_output',
      `Extraction output failed local schema validation: ${why}.`);
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('payload is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.template !== 'string' || !VERTICAL_TEMPLATES.some((t) => t.key === o.template)) {
    fail(`unknown template "${String(o.template)}"`);
  }
  const merchant = o.merchant as Record<string, unknown> | undefined;
  if (!merchant || typeof merchant !== 'object' || !Array.isArray(merchant.fields) ||
      !merchant.fields.every(isFieldEntry)) {
    fail('merchant.fields is not a valid field-entry list');
  }
  if (!Array.isArray(o.offerings) || !o.offerings.every((item) => {
    if (!item || typeof item !== 'object') return false;
    const i = item as Record<string, unknown>;
    return typeof i.type === 'string' && Array.isArray(i.fields) && i.fields.every(isFieldEntry);
  })) {
    fail('offerings is not a valid list of typed field-entry groups');
  }
  return raw as ExtractionOutput;
}

async function callModel(pages: PageResult[]): Promise<ExtractionOutput> {
  const pageBlocks = pages
    .filter((p) => p.ok && p.markdown)
    .map((p, i) =>
      `<page index="${i + 1}" url="${p.url}" title="${p.title ?? ''}">\n${p.markdown!.slice(0, MAX_CHARS_PER_PAGE)}\n</page>`)
    .join('\n\n');

  const payload = await getExtractionProvider().extract({
    system: `${SYSTEM_PROMPT}\n\nTemplate catalog:\n${templateCatalog()}`,
    user: `Extract structured commerce data from these pages:\n\n${pageBlocks}`,
    schema: OUTPUT_SCHEMA as unknown as Record<string, unknown>,
    schemaName: 'commerce_extraction',
  });
  return validateExtraction(payload);
}

/* ── post-processing: coerce + provenance + review flags ── */

function coerce(field: FieldSchema, raw: string): OfferingValues[string] | undefined {
  const v = raw.trim();
  if (!v) return undefined;
  if (field.type === 'number' || field.type === 'money') {
    const n = Number(v.replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : undefined;
  }
  if (field.type === 'boolean') return /^(true|yes)$/i.test(v);
  if (field.type === 'tags') return v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  if (field.type === 'select' && field.options) {
    const match = field.options.find((o) => o.toLowerCase() === v.toLowerCase());
    return match ?? v;
  }
  return v;
}

function provenanceFor(
  entry: FieldEntry,
  field: FieldSchema | undefined,
  pagesByUrl: Map<string, PageResult>,
  fallbackUrl: string,
): { prov: FieldProvenance; review: boolean } {
  const page = pagesByUrl.get(entry.sourceUrl);
  const sourceUrl = page ? entry.sourceUrl : fallbackUrl;
  const src = page ?? pagesByUrl.get(fallbackUrl);
  const review = fieldRequiresReview(entry.key, field?.type);
  const confidence = review && entry.confidence === 'high' ? 'medium' : entry.confidence;
  return {
    review,
    prov: {
      sourceUrl,
      sourceTitle: src?.title,
      sourceExcerpt: entry.excerpt ? entry.excerpt.slice(0, EXCERPT_MAX) : undefined,
      confidence,
      reviewStatus: 'unreviewed',
      provider: 'firecrawl',
      extractedAt: new Date().toISOString(),
      contentHash: src?.contentHash || undefined,
    },
  };
}

export async function runExtraction(job: ImportJob): Promise<ImportResult> {
  const okPages = job.pages.filter((p) => p.ok && p.markdown);
  if (okPages.length === 0) {
    throw new ImportError(422, 'no_content', 'No pages were successfully crawled — nothing to extract.');
  }
  const raw = await callModel(okPages);
  const template = templateByKey(raw.template);
  const pagesByUrl = new Map(okPages.map((p) => [p.url, p]));
  const fallbackUrl = okPages[0].url;

  /* merchant-level fields */
  const merchantProvenance: ProvenanceMap = {};
  const merchantVals: Record<string, string> = {};
  for (const entry of raw.merchant.fields) {
    if (!['name', 'tagline', 'location', 'currency'].includes(entry.key)) continue;
    merchantVals[entry.key] = entry.value.trim();
    merchantProvenance[entry.key] = provenanceFor(entry, undefined, pagesByUrl, fallbackUrl).prov;
  }
  const currency = /^[A-Z]{3}$/.test(merchantVals.currency ?? '') ? merchantVals.currency : 'USD';

  /* offerings */
  const offerings: Offering[] = [];
  for (const item of raw.offerings) {
    const schema = template.offeringTypes.find((t) => t.key === item.type);
    if (!schema) continue;
    const values: OfferingValues = {};
    const provenance: ProvenanceMap = {};
    const needs: string[] = [];
    for (const entry of item.fields) {
      const field = schema.fields.find((f) => f.key === entry.key);
      if (!field) continue;
      const coerced = coerce(field, entry.value);
      if (coerced === undefined) continue;
      values[field.key] = coerced;
      const { prov, review } = provenanceFor(entry, field, pagesByUrl, fallbackUrl);
      provenance[field.key] = prov;
      if (review) needs.push(field.key);
    }
    if (values.name === undefined) continue; // every template type names offerings via `name`
    offerings.push({
      id: `off_${schema.key}_${hexId(6)}`,
      type: schema.key,
      status: 'active',
      values,
      provenance,
      needsConfirmation: needs.length ? needs : undefined,
    });
  }

  /* resolve relation fields (extracted as names) to offering ids */
  for (const schema of template.offeringTypes) {
    if (!schema.relation) continue;
    const targets = offerings.filter((o) => o.type === schema.relation!.targetType);
    for (const o of offerings.filter((x) => x.type === schema.key)) {
      const rawName = String(o.values[schema.relation.fieldKey] ?? '').toLowerCase();
      if (!rawName) continue;
      const hit = targets.find((t) => {
        const n = String(t.values.name ?? '').toLowerCase();
        return n === rawName || n.includes(rawName) || rawName.includes(n);
      });
      if (hit) o.values[schema.relation.fieldKey] = hit.id;
    }
  }

  const name = merchantVals.name || job.domain;
  return {
    kind: 'imported',
    provider: 'firecrawl',
    template: template.key,
    sourceLabel: `firecrawl import · ${job.domain} · ${okPages.length} page(s)`,
    suggestedSlug: slugify(merchantVals.name || job.domain.split('.')[0]),
    name,
    location: merchantVals.location || undefined,
    currency,
    tagline: merchantVals.tagline || undefined,
    disclaimer:
      'Draft imported from public website data. Prices, schedules and availability are unverified estimates that require merchant confirmation. No live inventory. No real bookings or payments.',
    offeringTypes: JSON.parse(JSON.stringify(template.offeringTypes)),
    offerings,
    flows: buildFlows(template.key, offerings),
    merchantProvenance,
  };
}
