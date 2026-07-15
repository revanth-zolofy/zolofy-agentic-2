/* ------------------------------------------------------------------ */
/*  Generic importer: given a website URL, return structured           */
/*  offerings. Curated public-data sources are matched by domain;      */
/*  unknown domains get a starter template so ANY merchant can be      */
/*  onboarded through the same flow.                                   */
/* ------------------------------------------------------------------ */

import type { ImportResult, OfferingTypeSchema } from './types';
import { slugify } from './types';
import { curatedSources } from '../_merchants';

function domainOf(url: string): string | null {
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

const STARTER_TYPES: OfferingTypeSchema[] = [
  {
    key: 'services',
    label: 'Services',
    labelSingular: 'Service',
    description: 'What this merchant sells or executes.',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'unit', label: 'Unit', type: 'text', help: 'e.g. per hour, per order, per night' },
      { key: 'price', label: 'Price', type: 'money' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    listColumns: ['name', 'unit', 'price'],
  },
  {
    key: 'policies',
    label: 'Policies',
    labelSingular: 'Policy',
    description: 'Rules agents must respect before quoting or executing.',
    fields: [
      { key: 'name', label: 'Policy', type: 'text', required: true },
      { key: 'summary', label: 'Summary', type: 'textarea', required: true },
    ],
    listColumns: ['name'],
  },
];

export function runImport(websiteUrl: string): ImportResult {
  const domain = domainOf(websiteUrl);
  const curated = domain
    ? curatedSources.find((s) => s.domains.some((d) => d.replace(/^www\./, '') === domain))
    : undefined;

  if (curated) {
    return {
      kind: 'curated',
      sourceLabel: `curated public data · ${domain}`,
      suggestedSlug: curated.suggestedSlug,
      name: curated.name,
      location: curated.location,
      currency: curated.currency,
      tagline: curated.tagline,
      disclaimer: curated.disclaimer,
      /* deep-ish copy so onboarding edits never mutate the seed module */
      offeringTypes: JSON.parse(JSON.stringify(curated.offeringTypes)),
      offerings: JSON.parse(JSON.stringify(curated.offerings)),
    };
  }

  return {
    kind: 'starter',
    sourceLabel: domain ? `no curated source for ${domain} · starter schema` : 'starter schema',
    suggestedSlug: domain ? slugify(domain.split('.')[0]) : '',
    currency: 'USD',
    disclaimer:
      'Demo merchant. Offerings must be entered and confirmed by the merchant. No real bookings or payments.',
    offeringTypes: JSON.parse(JSON.stringify(STARTER_TYPES)),
    offerings: [],
  };
}

/** Domains with curated data, surfaced in the onboarding UI so the
 *  hint text stays data-driven (no merchant names in components). */
export function curatedDomainHints(): string[] {
  return curatedSources.map((s) => s.domains[0]);
}
