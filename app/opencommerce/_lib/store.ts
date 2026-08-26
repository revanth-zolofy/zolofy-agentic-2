/* ------------------------------------------------------------------ */
/*  Contract store — Phase 1: localStorage-backed, per-browser.       */
/*  The interface is the seam for a Convex-backed swap later; no      */
/*  caller knows where contracts live.                                */
/*                                                                    */
/*  Keys:                                                             */
/*    oc:merchants:v1        → MerchantConfig[]                       */
/*    oc:{slug}:draft:v1     → CommerceContract (channel: draft)      */
/*    oc:{slug}:published:v1 → CommerceContract (channel: published)  */
/* ------------------------------------------------------------------ */

import type { CommerceContract, MerchantConfig, Offering } from './types';

const INDEX_KEY = 'oc:merchants:v1';
const draftKey = (slug: string) => `oc:${slug}:draft:v1`;
const publishedKey = (slug: string) => `oc:${slug}:published:v1`;

function read<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full/unavailable — demo store degrades silently */
  }
}

export function listMerchants(): MerchantConfig[] {
  return read<MerchantConfig[]>(INDEX_KEY) ?? [];
}

export function getMerchant(slug: string): MerchantConfig | null {
  return listMerchants().find((m) => m.slug === slug) ?? null;
}

export function slugTaken(slug: string): boolean {
  return getMerchant(slug) !== null;
}

/** Creating a merchant generates every workspace artifact at once:
 *  merchant record, draft contract v1, published placeholder (absent
 *  until first publish → pilot shows draft status), and session/trace
 *  namespaces (carried on the config). */
export function createMerchant(config: MerchantConfig, offerings: Offering[]): CommerceContract {
  const merchants = listMerchants().filter((m) => m.slug !== config.slug);
  write(INDEX_KEY, [...merchants, config]);

  const draft: CommerceContract = {
    merchantSlug: config.slug,
    channel: 'draft',
    version: 1,
    updatedAt: new Date().toISOString(),
    merchant: config,
    offerings,
  };
  write(draftKey(config.slug), draft);
  return draft;
}

export function loadDraft(slug: string): CommerceContract | null {
  return read<CommerceContract>(draftKey(slug));
}

export function saveDraft(contract: CommerceContract): CommerceContract {
  const next: CommerceContract = {
    ...contract,
    channel: 'draft',
    version: contract.version + 1,
    updatedAt: new Date().toISOString(),
  };
  write(draftKey(contract.merchantSlug), next);
  return next;
}

export function loadPublished(slug: string): CommerceContract | null {
  return read<CommerceContract>(publishedKey(slug));
}

/**
 * Forget this browser's legacy local contracts for a merchant.
 *
 * The canonical workspace is server-backed, so a leftover local draft is
 * at best a stale copy and at worst a confusing second source of truth.
 * This is the explicit "Discard" the Merchant Lab offers once the merchant
 * has decided they do not want to import it; nothing removes local state
 * on the merchant's behalf.
 */
export function discardLocal(slug: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(draftKey(slug));
    window.localStorage.removeItem(publishedKey(slug));
    write(INDEX_KEY, listMerchants().filter((m) => m.slug !== slug));
  } catch {
    /* storage unavailable — nothing to discard */
  }
}

/** Publish = copy the current draft to the published channel. */
export function publish(slug: string): CommerceContract | null {
  const draft = loadDraft(slug);
  if (!draft) return null;
  const pub: CommerceContract = {
    ...draft,
    channel: 'published',
    publishedAt: new Date().toISOString(),
  };
  write(publishedKey(slug), pub);
  return pub;
}
