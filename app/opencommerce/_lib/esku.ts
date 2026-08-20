/* ------------------------------------------------------------------ */
/*  E-SKU v0.1 — an executable, merchant-authorised offer.             */
/*                                                                     */
/*  An E-SKU may only be minted from merchant-confirmed contract       */
/*  values. Anything the merchant has not confirmed stays explicitly   */
/*  unresolved and blocks authorisation — price, availability, policy  */
/*  and compatibility are never inferred here.                         */
/*                                                                     */
/*  Generic: no merchant-specific logic. Persistence is the same       */
/*  browser-local model the rest of this demo uses.                    */
/* ------------------------------------------------------------------ */

import type { CommerceContract, PilotFlow } from './types';
import { hexId } from './types';
import type { ResolvedOffer, VarMap } from './resolver';
import { listMerchants } from './store';

export const ESKU_VERSION = '0.1';

/** How long a minted price stays honourable without re-resolution. */
export const ESKU_TTL_MS = 15 * 60 * 1000;

export type ESkuStatus = 'active' | 'consumed' | 'expired' | 'invalidated';

export type ESkuComponent = {
  slot: string;
  offering_id: string;
  name: string;
  amount: number;
  basis: string;
};

export type ESkuCheckout = {
  type: 'merchant_handoff';
  reference: string;
  /** merchant-owned destination, from contract config — never invented */
  url?: string;
};

export type ESkuPolicy = { name: string; summary: string };

export type ESku = {
  version: typeof ESKU_VERSION;
  id: string;
  merchant_id: string;
  contract_version: number;
  components: ESkuComponent[];
  resolved_parameters: Record<string, string | number | boolean>;
  /** Human-readable facts this offer rests on, frozen at resolution time —
   *  the buyer's resolved request plus every rule/assumption applied.
   *  Never re-derived later: the contract may have changed since. */
  applied: string[];
  /** Merchant policies relevant to this offer, frozen at resolution time. */
  policies: ESkuPolicy[];
  price: number;
  currency: string;
  status: ESkuStatus;
  created_at: string;
  expires_at: string;
  trace_id: string;
  checkout: ESkuCheckout;
};

/* ── authorisation gate ── */

export type AuthorisationCheck = {
  authorised: boolean;
  /** human-readable reasons the offer cannot be made checkout-ready */
  blockers: string[];
};

/** An offer is checkout-ready only when every component it prices is
 *  merchant-confirmed and every required component resolved. */
export function checkAuthorisation(offer: ResolvedOffer): AuthorisationCheck {
  const blockers: string[] = [];
  for (const line of offer.lines) {
    if (line.toConfirm) blockers.push(`${line.slotLabel}: price not confirmed by the merchant`);
  }
  for (const u of offer.unfilled) {
    if (u.required) blockers.push(`${u.slotLabel}: no option matches your request`);
  }
  if (offer.lines.length === 0) blockers.push('Nothing could be resolved from your request');
  return { authorised: blockers.length === 0, blockers };
}

/* ── minting ── */

export function mintESku(
  contract: CommerceContract,
  flow: PilotFlow,
  offer: ResolvedOffer,
  vars: VarMap,
): ESku | null {
  if (!checkAuthorisation(offer).authorised) return null;

  const now = Date.now();
  const merchant = contract.merchant;
  const id = `esku_${hexId(8)}`;
  const resolvedVariables = flow.variables.filter((v) => vars[v.key] !== undefined && vars[v.key] !== '');
  return {
    version: ESKU_VERSION,
    id,
    merchant_id: merchant.slug,
    contract_version: contract.version,
    components: offer.lines.map((l) => ({
      slot: l.slotKey,
      offering_id: l.offeringId,
      name: l.name,
      amount: l.amount,
      basis: l.calcNote,
    })),
    resolved_parameters: Object.fromEntries(resolvedVariables.map((v) => [v.key, vars[v.key]])),
    applied: [
      ...resolvedVariables.map((v) =>
        `${v.label}: ${v.type === 'boolean' ? (vars[v.key] ? 'Yes' : 'No') : String(vars[v.key])}`),
      ...offer.assumptions,
      'Every price shown is merchant-confirmed',
    ],
    policies: offer.policies,
    price: offer.total,
    currency: offer.currency,
    status: 'active',
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + ESKU_TTL_MS).toISOString(),
    trace_id: `${merchant.namespaces.traces}_${hexId(6)}`,
    checkout: {
      type: 'merchant_handoff',
      reference: `chk_${hexId(8)}`,
      url: merchant.websiteUrl,
    },
  };
}

/* ── lifecycle: active → consumed | expired | invalidated ── */

/** Status with expiry applied. Never revives a terminal status. */
export function effectiveStatus(esku: ESku, now = Date.now()): ESkuStatus {
  if (esku.status !== 'active') return esku.status;
  return Date.parse(esku.expires_at) <= now ? 'expired' : esku.status;
}

export function isSpendable(esku: ESku, now = Date.now()): boolean {
  return effectiveStatus(esku, now) === 'active';
}

/** Buyer accepted and was handed to the merchant's checkout. */
export function consume(esku: ESku): ESku {
  return isSpendable(esku) ? { ...esku, status: 'consumed' } : { ...esku, status: effectiveStatus(esku) };
}

/** Inputs changed underneath the offer — the price is no longer honourable. */
export function invalidate(esku: ESku): ESku {
  return esku.status === 'active' ? { ...esku, status: 'invalidated' } : esku;
}

export function msRemaining(esku: ESku, now = Date.now()): number {
  return Math.max(0, Date.parse(esku.expires_at) - now);
}

/* ── persistence (browser-local, same model as the contract store) ── */

const eskuKey = (slug: string) => `oc:${slug}:eskus:v1`;

export function recordESku(esku: ESku): void {
  if (typeof window === 'undefined') return;
  try {
    const key = eskuKey(esku.merchant_id);
    const all = JSON.parse(window.localStorage.getItem(key) ?? '[]') as ESku[];
    const next = [esku, ...all.filter((e) => e.id !== esku.id)].slice(0, 50);
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* storage unavailable — the surface still works for this session */
  }
}

export function listESkus(slug: string): ESku[] {
  if (typeof window === 'undefined') return [];
  try {
    return JSON.parse(window.localStorage.getItem(eskuKey(slug)) ?? '[]') as ESku[];
  } catch {
    return [];
  }
}

/** Look up one E-SKU by id, scanning every known merchant's browser-local
 *  store. Powers /q/[id], which does not carry the merchant slug in its URL. */
export function findESkuById(id: string): ESku | null {
  if (typeof window === 'undefined') return null;
  for (const merchant of listMerchants()) {
    const found = listESkus(merchant.slug).find((e) => e.id === id);
    if (found) return found;
  }
  return null;
}
