/* ------------------------------------------------------------------ */
/*  Generic pilot resolver — deterministic, config-driven.             */
/*  Parses buyer intent against flow variable rules and assembles a    */
/*  resolved offer from offering relationships. No LLM, no merchant-   */
/*  specific logic: every rule comes from the merchant's contract.     */
/* ------------------------------------------------------------------ */

import type {
  CommerceContract, FlowVariable, Offering, OfferSlot, PilotFlow,
} from './types';
import { fmtMoney } from './types';

export type VarValue = string | number | boolean;
export type VarMap = Record<string, VarValue>;

const WORD_NUMS: Record<string, number> = {
  a: 1, one: 1, two: 2, couple: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

function toNumber(raw: string): number | null {
  const cleaned = raw.replace(/[$,]/g, '').trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
  return WORD_NUMS[cleaned] ?? null;
}

function clamp(n: number, min?: number, max?: number): number {
  let out = n;
  if (min !== undefined) out = Math.max(min, out);
  if (max !== undefined) out = Math.min(max, out);
  return out;
}

/** Deterministic extraction of flow variables from free-text intent. */
export function parseIntent(flow: PilotFlow, text: string): VarMap {
  const t = text.toLowerCase();
  const out: VarMap = {};
  for (const v of flow.variables) {
    if (v.type === 'number' && v.parse?.patterns) {
      for (const p of v.parse.patterns) {
        let m: RegExpMatchArray | null = null;
        try { m = t.match(new RegExp(p, 'i')); } catch { /* bad config pattern — skip */ }
        const captured = m?.slice(1).find((g) => g !== undefined);
        if (captured !== undefined) {
          const n = toNumber(captured);
          if (n !== null) { out[v.key] = clamp(n, v.min, v.max); break; }
        }
      }
    }
    if (v.type === 'select' && v.parse?.keywordMap) {
      for (const [k, val] of Object.entries(v.parse.keywordMap)) {
        if (t.includes(k)) { out[v.key] = val; break; }
      }
    }
    if (v.type === 'boolean' && v.parse?.keywords) {
      out[v.key] = v.parse.keywords.some((k) => t.includes(k));
    }
    if (out[v.key] === undefined && v.default !== undefined) out[v.key] = v.default;
  }
  return out;
}

export function missingRequired(flow: PilotFlow, vars: VarMap): FlowVariable[] {
  return flow.variables.filter((v) => {
    if (!v.required) return false;
    const val = vars[v.key];
    return val === undefined || val === '' || (v.type === 'number' && !Number.isFinite(Number(val)));
  });
}

/* ── offer assembly ── */

export type OfferLine = {
  slotKey: string;
  slotLabel: string;
  offeringId: string;
  name: string;
  amount: number;
  calcNote: string;
  toConfirm: boolean;
  optional: boolean;
  alternatives: { id: string; name: string; amount: number }[];
};

export type ResolvedOffer = {
  lines: OfferLine[];
  unfilled: { slotLabel: string; required: boolean }[];
  total: number;
  currency: string;
  budget?: { limit: number; within: boolean; diff: number };
  assumptions: string[];
  policies: { name: string; summary: string }[];
};

function fieldVal(o: Offering, field: string): string | number | boolean | string[] | undefined {
  return o.values[field];
}

function passes(o: Offering, slot: OfferSlot, vars: VarMap): boolean {
  for (const f of slot.filters ?? []) {
    const target = f.valueFrom !== undefined ? vars[f.valueFrom] : f.value;
    if (target === undefined || target === '') continue; // unset variable → filter not applied
    const val = fieldVal(o, f.field);
    if (f.op === 'includes') {
      if (!String(val ?? '').toLowerCase().includes(String(target).toLowerCase())) return false;
    } else if (f.op === 'eq') {
      if (String(val ?? '') !== String(target)) return false;
    } else {
      const a = Number(val); const b = Number(target);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      if (f.op === 'gte' && !(a >= b)) return false;
      if (f.op === 'lte' && !(a <= b)) return false;
    }
  }
  if (slot.filterByVariable) {
    const v = vars[slot.filterByVariable.variable];
    if (v !== undefined && v !== '' && String(fieldVal(o, slot.filterByVariable.field) ?? '') !== String(v)) {
      return false;
    }
  }
  return true;
}

/** Remove intent spans already consumed by variable extraction so
 *  keyword boost can't fire on them (e.g. "four-night" must not boost
 *  an offering named "Night Fishing"). */
function stripParsedSpans(flow: PilotFlow, intent: string): string {
  let out = intent;
  for (const v of flow.variables) {
    for (const p of v.parse?.patterns ?? []) {
      try { out = out.replace(new RegExp(p, 'gi'), ' '); } catch { /* bad config pattern */ }
    }
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordScore(o: Offering, intent: string): number {
  const words = String(o.values.name ?? '').toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  return words.filter((w) => new RegExp(`\\b${escapeRe(w)}\\b`).test(intent)).length;
}

function rank(candidates: Offering[], slot: OfferSlot, intent: string): Offering[] {
  const scored = candidates.map((o) => ({ o, s: slot.keywordBoost ? keywordScore(o, intent) : 0 }));
  scored.sort((x, y) => {
    if (y.s !== x.s) return y.s - x.s;
    for (const rule of slot.prefer ?? []) {
      const a = fieldVal(x.o, rule.field);
      const b = fieldVal(y.o, rule.field);
      let c = 0;
      if (typeof a === 'boolean' || typeof b === 'boolean') c = Number(a ?? false) - Number(b ?? false);
      else if (typeof a === 'number' || typeof b === 'number') c = Number(a ?? 0) - Number(b ?? 0);
      else c = String(a ?? '').localeCompare(String(b ?? ''));
      if (c !== 0) return rule.direction === 'asc' ? c : -c;
    }
    return 0;
  });
  return scored.map((x) => x.o);
}

function priceFor(o: Offering, slot: OfferSlot, vars: VarMap, currency: string): { amount: number; note: string } {
  const rule = slot.price;
  if (!rule) return { amount: 0, note: 'included' };
  const base = Number(fieldVal(o, rule.field) ?? 0);
  let mult = 1;
  const parts: string[] = [fmtMoney(base, currency)];
  for (const k of rule.multiplyBy ?? []) {
    const n = Number(vars[k]);
    if (Number.isFinite(n) && n > 0) { mult *= n; parts.push(`× ${n} ${k.replace(/_/g, ' ')}`); }
  }
  if (rule.factor && rule.factor !== 1) { mult *= rule.factor; parts.push(`× ${rule.factor}`); }
  if (rule.factorWhen && vars[rule.factorWhen.variable] === true) {
    mult *= rule.factorWhen.factor;
    parts.push(`× ${rule.factorWhen.factor} (round trip)`);
  }
  const note = parts.length > 1 ? parts.join(' ') : `${parts[0]}${rule.unitNote ? ` ${rule.unitNote}` : ''}`;
  return { amount: base * mult, note };
}

export function resolveOffer(
  contract: CommerceContract,
  flow: PilotFlow,
  vars: VarMap,
  intentText: string,
  overrides: Record<string, string> = {}
): ResolvedOffer {
  const intent = stripParsedSpans(flow, intentText.toLowerCase());
  const currency = contract.merchant.currency;
  const lines: OfferLine[] = [];
  const unfilled: ResolvedOffer['unfilled'] = [];
  const assumptions: string[] = [];
  let anyToConfirm = false;

  for (const slot of flow.slots) {
    if (slot.enabledBy && vars[slot.enabledBy] !== true) continue;

    const candidates = contract.offerings.filter(
      (o) => o.type === slot.offeringType && o.status === 'active' && passes(o, slot, vars)
    );
    const ranked = rank(candidates, slot, intent);
    if (ranked.length === 0) {
      unfilled.push({ slotLabel: slot.label, required: !!slot.required });
      assumptions.push(`No compatible option found for “${slot.label}” with the current inputs.`);
      continue;
    }

    const picked = (overrides[slot.key] && ranked.find((o) => o.id === overrides[slot.key])) || ranked[0];
    const { amount, note } = priceFor(picked, slot, vars, currency);
    const toConfirm = !!slot.price && !!picked.needsConfirmation?.includes(slot.price.field);
    if (toConfirm) anyToConfirm = true;
    if (slot.assumption) assumptions.push(slot.assumption);

    lines.push({
      slotKey: slot.key,
      slotLabel: slot.label,
      offeringId: picked.id,
      name: String(picked.values.name ?? picked.id),
      amount,
      calcNote: note,
      toConfirm,
      optional: !slot.required,
      alternatives: ranked
        .filter((o) => o.id !== picked.id)
        .slice(0, 4)
        .map((o) => ({
          id: o.id,
          name: String(o.values.name ?? o.id),
          amount: priceFor(o, slot, vars, currency).amount,
        })),
    });
  }

  if (anyToConfirm) {
    assumptions.push('Amounts marked “to confirm” are estimates from public data and require merchant confirmation.');
  }

  const total = lines.reduce((s, l) => s + l.amount, 0);

  let budget: ResolvedOffer['budget'];
  if (flow.budgetVariable) {
    const limit = Number(vars[flow.budgetVariable]);
    if (Number.isFinite(limit) && limit > 0) {
      budget = { limit, within: total <= limit, diff: Math.abs(limit - total) };
    }
  }

  const wanted = (flow.policyCategories ?? []).map((c) => c.toLowerCase());
  const policies = contract.offerings
    .filter((o) => o.type === 'policies' && o.status === 'active' &&
      wanted.includes(String(o.values.category ?? '').toLowerCase()))
    .map((o) => ({ name: String(o.values.name ?? ''), summary: String(o.values.summary ?? '') }));

  return { lines, unfilled, total, currency, budget, assumptions, policies };
}
