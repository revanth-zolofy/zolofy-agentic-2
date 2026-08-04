/* ------------------------------------------------------------------ */
/*  Generic OpenCommerce merchant / contract model.                   */
/*  No merchant-specific data belongs in this file — merchants are    */
/*  defined entirely in app/opencommerce/_merchants/ and at runtime.  */
/* ------------------------------------------------------------------ */

export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'select' | 'boolean' | 'tags';

export type FieldSchema = {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  min?: number;
  max?: number;
  unit?: string;
  help?: string;
};

export type OfferingTypeSchema = {
  key: string;
  label: string;
  labelSingular: string;
  description?: string;
  fields: FieldSchema[];
  /** field keys shown as table columns in Merchant Lab */
  listColumns: string[];
  /** e.g. rooms.property → properties: rendered as a select over sibling offerings */
  relation?: { fieldKey: string; targetType: string };
};

export type OfferingValues = Record<string, string | number | boolean | string[]>;

/* ── per-field provenance (Import Pipeline v1) ── */

export type ProvenanceProvider = 'firecrawl' | 'curated' | 'manual';
export type ProvenanceConfidence = 'high' | 'medium' | 'low';
export type ReviewStatus = 'unreviewed' | 'confirmed' | 'edited' | 'rejected';

export type FieldProvenance = {
  sourceUrl: string;
  sourceTitle?: string;
  /** short quote from the source page (never full page content) */
  sourceExcerpt?: string;
  confidence: ProvenanceConfidence;
  reviewStatus: ReviewStatus;
  provider: ProvenanceProvider;
  extractedAt: string;
  /** sha-256 of the source page content at extraction time */
  contentHash?: string;
};

export type ProvenanceMap = Record<string, FieldProvenance>;

export type Offering = {
  id: string;
  type: string;
  status: 'active' | 'inactive';
  /** field keys whose imported values are uncertain (pricing, availability, …).
   *  Derived from provenance for imported offerings; kept for back-compat. */
  needsConfirmation?: string[];
  values: OfferingValues;
  /** per-field extraction provenance, keyed by field key */
  provenance?: ProvenanceMap;
};

/** Field keys that always require merchant review when imported:
 *  prices, rates, schedules, capacity and anything availability-like.
 *  Live availability is never inferred — these are estimates only. */
export function fieldRequiresReview(key: string, type?: FieldType): boolean {
  if (type === 'money') return true;
  return /price|rate|fee|cost|amount|schedule|time|hour|availab|capacity|sleeps|nights/i.test(key);
}

export type MerchantConfig = {
  slug: string;
  name: string;
  websiteUrl?: string;
  location?: string;
  currency: string;
  tagline?: string;
  disclaimer: string;
  offeringTypes: OfferingTypeSchema[];
  namespaces: { sessions: string; traces: string };
  source: 'website_import' | 'curated_import' | 'starter_template';
  createdAt: string;
  /** brand theme applied by the generic pilot runtime */
  theme?: { accent: string };
  /** configured agent flows rendered by the generic pilot runtime */
  flows?: PilotFlow[];
  /** provenance for merchant-level imported fields (name, tagline, location, currency) */
  provenance?: ProvenanceMap;
};

/* ── pilot runtime configuration (pure data — the runtime is generic) ── */

export type FlowVariable = {
  key: string;
  label: string;
  type: 'number' | 'select' | 'boolean';
  required?: boolean;
  min?: number;
  max?: number;
  options?: string[];
  /** focused question the agent asks when the value is missing */
  question: string;
  default?: string | number | boolean;
  /** deterministic intent extraction rules — no LLM involved */
  parse?: {
    patterns?: string[];                 // regex strings; first capture group
    keywords?: string[];                 // boolean: true if any keyword present
    keywordMap?: Record<string, string>; // select: keyword → option value
  };
};

export type SlotFilter = {
  field: string;
  op: 'lte' | 'gte' | 'eq' | 'includes';
  value?: string | number | boolean;
  /** compare against a collected variable instead of a fixed value */
  valueFrom?: string;
};

export type OfferSlot = {
  key: string;
  label: string;
  offeringType: string;
  required?: boolean;
  /** boolean variable that switches this slot on/off */
  enabledBy?: string;
  filters?: SlotFilter[];
  /** equality filter applied only when the variable has a value */
  filterByVariable?: { field: string; variable: string };
  /** rank candidates by how many of their name words appear in the intent */
  keywordBoost?: boolean;
  prefer?: { field: string; direction: 'asc' | 'desc' }[];
  price?: {
    field: string;
    multiplyBy?: string[];               // numeric variable keys
    factor?: number;
    factorWhen?: { variable: string; factor: number }; // applied if boolean var is true
    unitNote?: string;
  };
  assumption?: string;
};

export type PilotFlow = {
  key: string;
  label: string;
  description: string;
  samplePrompts: string[];
  variables: FlowVariable[];
  slots: OfferSlot[];
  budgetVariable?: string;
  /** policy offerings (by their `category` value) attached to resolved offers */
  policyCategories?: string[];
  handoff: { label: string; note: string };
};

export type ContractChannel = 'draft' | 'published';

export type CommerceContract = {
  merchantSlug: string;
  channel: ContractChannel;
  version: number;
  updatedAt: string;
  publishedAt?: string;
  merchant: MerchantConfig;
  offerings: Offering[];
};

/** A curated public-data source the importer can match by domain —
 *  pure data in _merchants/, consumed by the same generic onboarding
 *  flow as any other merchant. */
export type ImportSource = {
  domains: string[];
  suggestedSlug: string;
  name: string;
  location: string;
  currency: string;
  tagline?: string;
  disclaimer: string;
  offeringTypes: OfferingTypeSchema[];
  offerings: Offering[];
  theme?: { accent: string };
  flows?: PilotFlow[];
};

export type ImportResult = {
  kind: 'imported' | 'curated_fallback' | 'starter';
  provider: ProvenanceProvider | 'none';
  sourceLabel: string;
  suggestedSlug: string;
  name?: string;
  location?: string;
  currency: string;
  tagline?: string;
  disclaimer: string;
  offeringTypes: OfferingTypeSchema[];
  offerings: Offering[];
  theme?: { accent: string };
  flows?: PilotFlow[];
  /** provenance for merchant-level fields */
  merchantProvenance?: ProvenanceMap;
  /** vertical template the extraction selected */
  template?: string;
};

/* ── import API wire types (client ↔ /api/opencommerce/import) ── */

export type MappedPage = { url: string; title?: string };

export type CrawlJobStatus = {
  jobId: string;
  status: 'running' | 'complete' | 'failed';
  error?: string;
  total: number;
  completed: number;
  /** page summaries only — scraped markdown never leaves the server */
  pages: { url: string; title?: string; contentHash: string; chars: number; ok: boolean; error?: string }[];
};

/* ── small shared helpers (pure, deterministic) ── */

export function hexId(len = 6): string {
  let out = '';
  for (let i = 0; i < len; i++) out += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return out;
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 32);
}

export function fmtMoney(v: number | string, currency: string): string {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  return `${currency} ${n.toLocaleString()}`;
}

export function fieldByKey(schema: OfferingTypeSchema, key: string): FieldSchema | undefined {
  return schema.fields.find((f) => f.key === key);
}
