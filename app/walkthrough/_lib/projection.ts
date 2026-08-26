/* ------------------------------------------------------------------ */
/*  The walkthrough's safe projection.                                 */
/*                                                                     */
/*  THE BOUNDARY. Everything the public page renders passes through    */
/*  this module first. Core records carry material a public surface    */
/*  must never hold — a Mandate record contains the signed             */
/*  `merchant_authorization` JWT, and a Session row carries the        */
/*  buyer's authorization grant digest. Rather than trusting each      */
/*  call site to remember that, the projections below are built by     */
/*  naming every field explicitly. Nothing is spread, nothing is       */
/*  passed through, and a new field added to a Core type upstream      */
/*  therefore cannot reach the browser by default.                     */
/*                                                                     */
/*  READ-ONLY. This module calls Core's read functions only. It        */
/*  creates nothing, approves nothing, authorizes nothing and executes */
/*  nothing, so browsing /walkthrough performs no write of any kind.   */
/*                                                                     */
/*  SERVER ONLY. Nothing here is importable from a client component: it     */
/*  reaches Core through the application layer, which refuses to run in a   */
/*  browser. The `server-only` package is deliberately not added as a       */
/*  dependency for a guard the transitive import already provides.          */
/*                                                                     */
/*  ONE PINNED SESSION. The recorded lifecycle comes from the exact    */
/*  Session named by OC_DEMO_SESSION_ID and from no other. There is    */
/*  deliberately no "most recent successful session" fallback: a       */
/*  public proof must be the transaction we meant to show, not         */
/*  whichever row a later re-seed happened to leave behind.            */
/* ------------------------------------------------------------------ */

import type {
  CommerceContractV0,
  CommerceEvent,
  ExecutionAttempt,
  MandateRecord,
  Quote,
} from '../../../packages/opencommerce-core/src/index';
import { effectiveMandateStatus } from '../../opencommerce/_lib/mandate-status';
import {
  readCoreExecution,
  readCoreQuote,
  readCoreSessionTrace,
  readPublishedCoreContract,
  readCoreMandate,
} from '../../opencommerce/_server/application';

export const WALKTHROUGH_MERCHANT = process.env.OC_DEMO_MERCHANT_ID ?? 'walkthrough-inn';

/* ── contract projection (drives the interactive resolver) ─────────── */

export type SafeInputField = {
  readonly key: string;
  readonly label: string;
  readonly prompt: string | null;
  readonly min: number | null;
  readonly max: number | null;
};

export type SafeContract = {
  readonly merchantId: string;
  readonly contractId: string;
  readonly version: number;
  readonly contractHash: string;
  readonly offeringName: string | null;
  readonly inputs: readonly SafeInputField[];
  readonly quoteTtlSeconds: number;
};

function projectContract(contract: CommerceContractV0): SafeContract {
  // The offering the pricing rules actually price. Named from the contract so
  // the page can never call it something the merchant did not.
  const priced = contract.offerings.items.find((item) => item.active);
  const name = typeof priced?.values.name === 'string' ? priced.values.name : null;

  return {
    merchantId: contract.merchant_id,
    contractId: contract.contract_id,
    version: contract.version,
    contractHash: contract.contract_hash,
    offeringName: name,
    inputs: contract.inputs.map((input) => ({
      key: input.key,
      label: input.label,
      prompt: input.prompt ?? null,
      min: typeof input.min === 'number' ? input.min : null,
      max: typeof input.max === 'number' ? input.max : null,
    })),
    quoteTtlSeconds: contract.quote_ttl.seconds,
  };
}

/* ── recorded lifecycle projection ─────────────────────────────────── */

export type SafeMoney = { readonly amountMinor: number; readonly currency: string };

export type SafeLineItem = {
  readonly lineId: string;
  readonly name: string;
  readonly amount: SafeMoney;
  readonly unitNote: string | null;
  readonly appliedRules: readonly string[];
  readonly quantityInputs: readonly string[];
};

export type SafeEvent = {
  readonly type: CommerceEvent['type'];
  readonly occurredAt: string;
};

export type SafeRecordedSession = {
  readonly merchantId: string;
  readonly sessionId: string;
  readonly intent: string;
  readonly inputs: Readonly<Record<string, string | number | boolean>>;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly contractHash: string;

  readonly quote: {
    readonly quoteId: string;
    readonly status: Quote['status'];
    readonly total: SafeMoney;
    readonly lineItems: readonly SafeLineItem[];
    readonly createdAt: string;
    readonly expiresAt: string;
  } | null;

  readonly mandate: {
    readonly mandateId: string;
    /** Derived, so a Mandate past its TTL never reads as usable. */
    readonly status: 'active' | 'lapsed' | 'consumed' | 'expired' | 'revoked';
    readonly bodyDigest: string;
    readonly issuedAt: string;
    readonly expiresAt: string;
    readonly updatedAt: string;
  } | null;

  readonly execution: {
    readonly attemptId: string;
    readonly state: ExecutionAttempt['state'];
    readonly adapterId: string;
    readonly providerReference: string | null;
    readonly failureCode: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
  } | null;

  readonly events: readonly SafeEvent[];
};

function projectQuote(quote: Quote): NonNullable<SafeRecordedSession['quote']> {
  return {
    quoteId: quote.quote_id,
    status: quote.status,
    total: { amountMinor: quote.total.amount_minor, currency: quote.total.currency },
    lineItems: quote.line_items.map((line) => ({
      lineId: line.line_id,
      name: line.name,
      amount: { amountMinor: line.amount.amount_minor, currency: line.amount.currency },
      unitNote: line.unit_note ?? null,
      appliedRules: [...line.applied_rules],
      quantityInputs: [...line.quantity_inputs],
    })),
    createdAt: quote.created_at,
    expiresAt: quote.expires_at,
  };
}

/**
 * Project a Mandate WITHOUT its merchant authorization.
 *
 * `record.merchant_authorization` is the signed JWT that carries the authority
 * itself. It is deliberately not read here — the page proves the Mandate
 * exists through its body digest and its lifecycle status, which is what a
 * reader needs, and nothing that could be replayed.
 */
function projectMandate(
  record: MandateRecord,
  now: number,
): NonNullable<SafeRecordedSession['mandate']> {
  return {
    mandateId: record.body.mandate_id,
    status: effectiveMandateStatus(record, now),
    bodyDigest: record.body_digest,
    issuedAt: record.body.issued_at,
    expiresAt: record.body.expires_at,
    updatedAt: record.updated_at,
  };
}

function projectExecution(attempt: ExecutionAttempt): NonNullable<SafeRecordedSession['execution']> {
  return {
    attemptId: attempt.execution_attempt_id,
    state: attempt.state,
    adapterId: attempt.adapter_id,
    providerReference: attempt.provider_reference ?? null,
    failureCode: attempt.failure_code ?? null,
    createdAt: attempt.created_at,
    updatedAt: attempt.updated_at,
  };
}

/* ── loaders ───────────────────────────────────────────────────────── */

export type ContractLoad =
  | { readonly ok: true; readonly contract: SafeContract }
  | { readonly ok: false };

export type RecordedLoad =
  | { readonly ok: true; readonly session: SafeRecordedSession }
  | { readonly ok: false; readonly reason: 'unconfigured' | 'unavailable' };

/**
 * The authoritative published contract.
 *
 * There is no cached or bundled fallback on purpose. If Core cannot be
 * reached, the page says so rather than pricing against a stale copy of a
 * merchant's commercial truth.
 */
export async function loadContract(): Promise<ContractLoad> {
  try {
    const contract = await readPublishedCoreContract(WALKTHROUGH_MERCHANT);
    if (contract === null) return { ok: false };
    return { ok: true, contract: projectContract(contract) };
  } catch {
    return { ok: false };
  }
}

export async function loadRecordedSession(now: number = Date.now()): Promise<RecordedLoad> {
  const sessionId = (process.env.OC_DEMO_SESSION_ID ?? '').trim();
  if (sessionId === '') return { ok: false, reason: 'unconfigured' };

  try {
    const { session, events } = await readCoreSessionTrace(WALKTHROUGH_MERCHANT, sessionId);

    const quote = session.quote_id === undefined
      ? null
      : await readCoreQuote(WALKTHROUGH_MERCHANT, session.quote_id);

    // Ids are recovered from the Session's own event log rather than stored
    // anywhere, so this reads exactly what happened and nothing more.
    const issued = events.find((event) => event.type === 'mandate_issued');
    const mandate = issued?.mandate_id === undefined
      ? null
      : await readCoreMandate(WALKTHROUGH_MERCHANT, sessionId, issued.mandate_id);

    const requested = [...events].reverse().find((event) => event.type === 'execution_requested');
    const attemptId = typeof requested?.payload.execution_attempt_id === 'string'
      ? requested.payload.execution_attempt_id
      : null;
    const execution = attemptId === null || mandate === null
      ? null
      : await readCoreExecution(
          WALKTHROUGH_MERCHANT,
          sessionId,
          mandate.body.mandate_id,
          attemptId,
        ).catch(() => null);

    return {
      ok: true,
      session: {
        merchantId: session.merchant_id,
        sessionId: session.session_id,
        intent: session.intent_snapshot,
        inputs: session.input_snapshot as Readonly<Record<string, string | number | boolean>>,
        contractId: session.contract_id,
        contractVersion: session.contract_version,
        contractHash: session.contract_hash,
        quote: quote === null ? null : projectQuote(quote),
        mandate: mandate === null ? null : projectMandate(mandate, now),
        execution: execution === null ? null : projectExecution(execution),
        events: events.map((event) => ({ type: event.type, occurredAt: event.occurred_at })),
      },
    };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}
