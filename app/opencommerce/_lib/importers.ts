/* ------------------------------------------------------------------ */
/*  Client-side import helpers.                                        */
/*                                                                     */
/*  The real import path is the server pipeline:                       */
/*    /api/opencommerce/import/{map,crawl,extract}                     */
/*  Every merchant — including curated ones like Kaani — goes through  */
/*  that same generic flow. The curated data in _merchants/ is used    */
/*  ONLY as an explicit cached fallback when the live pipeline is      */
/*  unavailable (missing keys, provider down), and it is labeled as    */
/*  such. Unknown merchants without a URL get a starter schema.        */
/* ------------------------------------------------------------------ */

import type { FieldProvenance, ImportResult, Offering, ProvenanceMap } from './types';
import { fieldByKey, fieldRequiresReview, slugify } from './types';
import { buildFlows, templateByKey } from './templates';
import { curatedSources } from '../_merchants';

export function domainOf(url: string): string | null {
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Stamp curated-cache provenance onto a seeded offering. Fields the seed
 *  already flags as needing confirmation stay unreviewed; the rest count
 *  as confirmed curated data. */
function stampCurated(offering: Offering, domain: string, extractedAt: string): Offering {
  const provenance: ProvenanceMap = {};
  for (const key of Object.keys(offering.values)) {
    const flagged = offering.needsConfirmation?.includes(key) ?? false;
    const prov: FieldProvenance = {
      sourceUrl: `https://${domain}`,
      sourceTitle: `${domain} (curated cache)`,
      confidence: flagged ? 'medium' : 'high',
      reviewStatus: flagged ? 'unreviewed' : 'confirmed',
      provider: 'curated',
      extractedAt,
    };
    provenance[key] = prov;
  }
  return { ...offering, provenance };
}

/** Explicit cached fallback for domains with curated data. Returns null for
 *  unknown domains. Only call this after the live pipeline failed — the UI
 *  must label the result as cached data, not a live import. */
export function curatedFallbackFor(url: string): ImportResult | null {
  const domain = domainOf(url);
  if (!domain) return null;
  const curated = curatedSources.find((s) =>
    s.domains.some((d) => d.replace(/^www\./, '') === domain));
  if (!curated) return null;

  const extractedAt = new Date().toISOString();
  const offerings = (JSON.parse(JSON.stringify(curated.offerings)) as Offering[])
    .map((o) => stampCurated(o, domain, extractedAt));

  return {
    kind: 'curated_fallback',
    provider: 'curated',
    sourceLabel: `cached curated data · ${domain} (live import unavailable)`,
    suggestedSlug: curated.suggestedSlug,
    name: curated.name,
    location: curated.location,
    currency: curated.currency,
    tagline: curated.tagline,
    disclaimer: curated.disclaimer,
    offeringTypes: JSON.parse(JSON.stringify(curated.offeringTypes)),
    offerings,
    theme: curated.theme ? { ...curated.theme } : undefined,
    flows: curated.flows ? JSON.parse(JSON.stringify(curated.flows)) : undefined,
  };
}

/** Starter schema for merchants onboarded without a website import. */
export function starterImport(url: string): ImportResult {
  const domain = url ? domainOf(url) : null;
  const generic = templateByKey('generic');
  return {
    kind: 'starter',
    provider: 'none',
    template: generic.key,
    sourceLabel: domain ? `starter schema for ${domain}` : 'starter schema',
    suggestedSlug: domain ? slugify(domain.split('.')[0]) : '',
    currency: 'USD',
    disclaimer:
      'Demo merchant. Offerings must be entered and confirmed by the merchant. No real bookings or payments.',
    offeringTypes: JSON.parse(JSON.stringify(generic.offeringTypes)),
    offerings: [],
    flows: buildFlows(generic.key, []),
  };
}

/** Domains with curated cached data, surfaced in the onboarding UI so hint
 *  text stays data-driven (no merchant names in components). */
export function curatedDomainHints(): string[] {
  return curatedSources.map((s) => s.domains[0]);
}

/** Count of fields still unreviewed across a set of offerings. */
export function unreviewedCount(offerings: Offering[]): number {
  return offerings.reduce((n, o) => {
    const fromProv = o.provenance
      ? Object.values(o.provenance).filter((p) => p.reviewStatus === 'unreviewed').length
      : 0;
    return n + (fromProv || (o.needsConfirmation?.length ?? 0));
  }, 0);
}

export { fieldByKey, fieldRequiresReview };
