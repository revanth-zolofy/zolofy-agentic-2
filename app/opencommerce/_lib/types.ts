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

export type Offering = {
  id: string;
  type: string;
  status: 'active' | 'inactive';
  /** field keys whose imported values are uncertain (pricing, availability, …) */
  needsConfirmation?: string[];
  values: OfferingValues;
};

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
  source: 'curated_import' | 'starter_template';
  createdAt: string;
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
};

export type ImportResult = {
  kind: 'curated' | 'starter';
  sourceLabel: string;
  suggestedSlug: string;
  name?: string;
  location?: string;
  currency: string;
  tagline?: string;
  disclaimer: string;
  offeringTypes: OfferingTypeSchema[];
  offerings: Offering[];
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
