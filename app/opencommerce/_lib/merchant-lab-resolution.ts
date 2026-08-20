/* ------------------------------------------------------------------ */
/*  Merchant Lab — Test Resolution and merchant approval.              */
/*                                                                     */
/*  Pure logic, deliberately free of React so it can be tested without */
/*  a browser. The workspace panel is a thin renderer over this.       */
/*                                                                     */
/*  AUTHORITY BOUNDARY. Test Resolution runs the real Core resolver by */
/*  creating a review-only Quote. It creates no Commerce Session, so   */
/*  it mints no buyer authorization grant: a merchant surface must     */
/*  never come into possession of a buyer's secret. Merchant approval  */
/*  moves a Quote to `issued` and stops there — the buyer authorizes,  */
/*  and only then is a Mandate issued.                                 */
/*                                                                     */
/*  No price is ever computed here. Every number displayed comes back  */
/*  from Core, which derives it from the merchant's own contract.      */
/* ------------------------------------------------------------------ */

import type {
  CreateDraftQuoteResult,
  InputDefinition,
  Quote,
  RawInputs,
  UnresolvableReason,
} from '../../../packages/opencommerce-core/src/index';
import type { CommerceContractV0 } from '../../../packages/opencommerce-core/src/index';
import type { FlowVariable } from './types';
import {
  CoreApiError,
  approveCoreQuote,
  createCoreQuote,
  type CoreApiRequestOptions,
} from './core-api-client';

export type TestResolutionOutcome =
  | { readonly kind: 'missing_inputs'; readonly missing: readonly InputDefinition[] }
  | { readonly kind: 'unresolvable'; readonly reasons: readonly UnresolvableReason[] }
  | { readonly kind: 'resolved'; readonly quote: Quote }
  | { readonly kind: 'failed'; readonly message: string };

export type ApprovalOutcome =
  | { readonly kind: 'approved'; readonly quote: Quote; readonly replayed: boolean }
  | { readonly kind: 'failed'; readonly message: string };

/* ── requirement fields ────────────────────────────────────────────────
 *
 * A merchant may reach Test Resolution from two places: a browser-local draft
 * (whose flow declares FlowVariables) or a published Core Contract (which
 * declares InputDefinitions). Both are projected onto one neutral shape so the
 * panel and its coercion logic never branch on where the merchant came from.
 */

export type TestInputKind = 'integer' | 'select' | 'boolean' | 'text';

export type TestInputField = {
  readonly key: string;
  readonly label: string;
  readonly kind: TestInputKind;
  readonly required: boolean;
  readonly options?: readonly string[];
  readonly prompt?: string;
};

export function fieldsFromFlowVariables(variables: readonly FlowVariable[]): readonly TestInputField[] {
  return variables.map((variable) => ({
    key: variable.key,
    label: variable.label,
    kind: variable.type === 'number' ? 'integer' : variable.type,
    required: variable.required === true,
    ...(variable.options === undefined ? {} : { options: variable.options }),
    ...(variable.question === undefined ? {} : { prompt: variable.question }),
  }));
}

export function fieldsFromCoreInputs(inputs: readonly InputDefinition[]): readonly TestInputField[] {
  return inputs.map((input) => ({
    key: input.key,
    label: input.label,
    kind: input.type,
    required: input.required === true,
    ...(input.options === undefined ? {} : { options: input.options }),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
  }));
}

/**
 * Turn the panel's string form state into the scalar inputs Core accepts.
 *
 * Blank optional values are omitted rather than sent as empty strings, so a
 * merchant leaving a field alone reproduces what a buyer omitting it would do.
 */
export function coerceTestInputs(
  fields: readonly TestInputField[],
  form: Readonly<Record<string, string>>,
): RawInputs {
  const inputs: Record<string, string | number | boolean> = {};
  for (const field of fields) {
    const raw = (form[field.key] ?? '').trim();
    if (raw === '') continue;
    if (field.kind === 'integer') {
      const parsed = Number(raw);
      // Core requires safe integers; a non-integer is left out so the resolver
      // reports it as missing rather than silently rounding a merchant's test.
      if (!Number.isSafeInteger(parsed)) continue;
      inputs[field.key] = parsed;
    } else if (field.kind === 'boolean') {
      inputs[field.key] = raw === 'true';
    } else {
      inputs[field.key] = raw;
    }
  }
  return inputs;
}

/** Convenience for the browser-local draft path. */
export function coerceFlowInputs(
  variables: readonly FlowVariable[],
  form: Readonly<Record<string, string>>,
): RawInputs {
  return coerceTestInputs(fieldsFromFlowVariables(variables), form);
}

/* ── published Core identity ───────────────────────────────────────────── */

export type PublishedCoreIdentity = {
  readonly merchant_id: string;
  readonly merchant_name: string;
  readonly contract_id: string;
  readonly version: number;
  readonly contract_hash: string;
  readonly flow_label: string | null;
  readonly offering_count: number;
  readonly quote_ttl_seconds: number;
  readonly fields: readonly TestInputField[];
};

/**
 * What a control surface needs to present a published merchant, taken from
 * Core rather than from anything this browser happens to remember.
 */
export function describePublishedContract(contract: CommerceContractV0): PublishedCoreIdentity {
  return {
    merchant_id: contract.merchant_id,
    merchant_name: contract.metadata.merchant_name ?? contract.merchant_id,
    contract_id: contract.contract_id,
    version: contract.version,
    contract_hash: contract.contract_hash,
    flow_label: contract.metadata.legacy_flow_label ?? null,
    offering_count: contract.offerings.items.length,
    quote_ttl_seconds: contract.quote_ttl.seconds,
    fields: fieldsFromCoreInputs(contract.inputs),
  };
}

function explain(error: unknown): string {
  if (error instanceof CoreApiError) return error.message;
  return error instanceof Error ? error.message : 'The request failed closed.';
}

/**
 * Run sample buyer requirements through the real Core resolver.
 *
 * Uses the public Quote endpoint, which can only ever produce a
 * `needs_merchant_review` Quote — it cannot issue, cannot authorize, and
 * cannot mint a Mandate.
 */
export async function runTestResolution(
  merchantId: string,
  inputs: RawInputs,
  options: CoreApiRequestOptions,
): Promise<TestResolutionOutcome> {
  let result: CreateDraftQuoteResult;
  try {
    result = await createCoreQuote(merchantId, inputs, options);
  } catch (error) {
    return { kind: 'failed', message: explain(error) };
  }
  if (result.status === 'missing_inputs') return { kind: 'missing_inputs', missing: result.missing };
  if (result.status === 'unresolvable') return { kind: 'unresolvable', reasons: result.reasons };
  return { kind: 'resolved', quote: result.quote };
}

/** Merchant approval of a Quote that is awaiting review. */
export async function approveTestQuote(
  merchantId: string,
  quoteId: string,
  adminPassword: string,
  options: CoreApiRequestOptions,
): Promise<ApprovalOutcome> {
  if (adminPassword.length === 0) {
    return { kind: 'failed', message: 'Enter the server administrator password to approve this offer.' };
  }
  try {
    const result = await approveCoreQuote(merchantId, quoteId, adminPassword, options);
    return { kind: 'approved', quote: result.quote, replayed: result.replayed };
  } catch (error) {
    return { kind: 'failed', message: explain(error) };
  }
}

/* ── display projection ─────────────────────────────────────────────── */

export type QuoteApprovalState = 'needs_merchant_review' | 'issued' | 'accepted' | 'rejected' | 'draft';

export type ResolvedLineSummary = {
  readonly line_id: string;
  readonly name: string;
  readonly offering_id: string;
  readonly amount_minor: number;
  readonly currency: string;
  readonly unit_note?: string;
  /** Contract rules that produced this line, in contract order. */
  readonly applied_rules: readonly string[];
  /** Buyer inputs folded into the amount, in contract order. */
  readonly quantity_inputs: readonly string[];
};

export type TestResolutionSummary = {
  readonly quote_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly requirements: readonly (readonly [string, string])[];
  readonly lines: readonly ResolvedLineSummary[];
  readonly total_amount_minor: number;
  readonly currency: string;
  readonly approval_state: QuoteApprovalState;
  readonly approval_required: boolean;
  readonly expires_at: string;
};

function displayValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value === null || value === undefined) return '—';
  return String(value);
}

/**
 * Everything the panel shows, derived from the Quote Core returned.
 * Nothing here recomputes a price or re-derives a rule.
 */
export function summarizeQuote(quote: Quote): TestResolutionSummary {
  return {
    quote_id: quote.quote_id,
    contract_id: quote.contract_id,
    contract_version: quote.contract_version,
    contract_hash: quote.contract_hash,
    requirements: Object.entries(quote.inputs).map(([key, value]) => [key, displayValue(value)] as const),
    lines: quote.line_items.map((line) => ({
      line_id: line.line_id,
      name: line.name,
      offering_id: line.offering_id,
      amount_minor: line.amount.amount_minor,
      currency: line.amount.currency,
      ...(line.unit_note === undefined ? {} : { unit_note: line.unit_note }),
      applied_rules: line.applied_rules,
      quantity_inputs: line.quantity_inputs,
    })),
    total_amount_minor: quote.total.amount_minor,
    currency: quote.currency,
    approval_state: quote.status,
    approval_required: quote.status === 'needs_merchant_review',
    expires_at: quote.expires_at,
  };
}

/** Minor units to a human string, without inventing a price. */
export function formatMinor(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`;
  }
}
