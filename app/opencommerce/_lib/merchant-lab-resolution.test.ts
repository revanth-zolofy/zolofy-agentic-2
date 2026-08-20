/**
 * Merchant Lab Test Resolution and approval.
 *
 * Driven through a recording fetch so every request the merchant surface makes
 * is inspectable. The load-bearing assertion is negative: this surface must
 * never touch a Session, an authorization, or a Mandate.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CommerceContractV0, Quote } from '../../../packages/opencommerce-core/src/index';
import type { FlowVariable } from './types';
import {
  approveTestQuote,
  coerceFlowInputs,
  coerceTestInputs,
  describePublishedContract,
  fieldsFromCoreInputs,
  fieldsFromFlowVariables,
  formatMinor,
  runTestResolution,
  summarizeQuote,
} from './merchant-lab-resolution';

const MERCHANT = 'lab-hotel';

const VARIABLES: readonly FlowVariable[] = [
  { key: 'nights', label: 'Nights', type: 'number', required: true, question: 'How many nights?' },
  { key: 'breakfast', label: 'Breakfast', type: 'boolean', required: false, question: 'Add breakfast?' },
  { key: 'room_style', label: 'Room style', type: 'select', options: ['garden', 'city'], question: 'Which room?' },
];

function reviewQuote(overrides: Partial<Quote> = {}): Quote {
  return {
    quote_id: 'quote:lab-1',
    merchant_id: MERCHANT,
    contract_id: 'oc:lab-hotel:stay',
    contract_version: 7,
    contract_hash: `sha256:${'a'.repeat(64)}`,
    inputs: { nights: 2, breakfast: true },
    line_items: [{
      line_id: 'line_room',
      pricing_rule_id: 'rule_room_rate',
      offering_id: 'room_standard',
      offering_type: 'rooms',
      name: 'Garden room',
      amount: { amount_minor: 36_500, currency: 'USD' },
      applied_rules: ['rule_room_rate', 'rule_required_room'],
      quantity_inputs: ['nights'],
      unit_note: '/ night',
    }],
    total: { amount_minor: 36_500, currency: 'USD' },
    currency: 'USD',
    status: 'needs_merchant_review',
    created_at: '2026-08-20T10:00:00.000Z',
    expires_at: '2026-08-20T10:15:00.000Z',
    ...overrides,
  } as Quote;
}

type Call = { readonly url: string; readonly method: string; readonly headers: Record<string, string>; readonly body: string };

function recorder(responder: (call: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
    };
    calls.push(call);
    const { status, body } = responder(call);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

/** The surfaces a merchant control plane must never touch. */
function assertNoBuyerSideEffects(calls: readonly Call[]) {
  for (const call of calls) {
    assert.ok(!call.url.includes('/sessions'), `merchant surface must not call a Session route: ${call.url}`);
    assert.ok(!call.url.includes('/authorize'), `merchant surface must not authorize: ${call.url}`);
    assert.ok(!call.url.includes('/mandates'), `merchant surface must not touch Mandates: ${call.url}`);
    assert.ok(!/\bGrant\b/.test(call.headers.authorization ?? ''), 'merchant surface must never present a buyer grant');
    assert.ok(!call.body.includes('grant_'), 'merchant surface must never send a buyer grant');
  }
}

describe('coercing sample requirements', () => {
  it('maps each declared variable to its scalar type', () => {
    assert.deepEqual(
      coerceFlowInputs(VARIABLES, { nights: '2', breakfast: 'true', room_style: 'garden' }),
      { nights: 2, breakfast: true, room_style: 'garden' },
    );
  });

  it('omits blank values rather than sending empty strings', () => {
    assert.deepEqual(
      coerceFlowInputs(VARIABLES, { nights: '3', breakfast: '', room_style: '   ' }),
      { nights: 3 },
    );
  });

  it('omits a non-integer number so the resolver reports it rather than rounding it', () => {
    assert.deepEqual(coerceFlowInputs(VARIABLES, { nights: '2.5' }), {});
    assert.deepEqual(coerceFlowInputs(VARIABLES, { nights: 'many' }), {});
  });

  it('ignores form keys that are not declared variables', () => {
    assert.deepEqual(coerceFlowInputs(VARIABLES, { nights: '1', smuggled: 'x' }), { nights: 1 });
  });
});

describe('Test Resolution', () => {
  it('runs the real resolver through the public Quote endpoint and returns a reviewed Quote', async () => {
    const quote = reviewQuote();
    const { calls, fetcher } = recorder(() => ({ status: 200, body: { status: 'created', quote, events: [] } }));

    const outcome = await runTestResolution(MERCHANT, { nights: 2, breakfast: true }, {
      fetch: fetcher,
      idempotencyKey: 'lab:test:1',
    });

    assert.equal(outcome.kind, 'resolved');
    if (outcome.kind !== 'resolved') return;
    assert.equal(outcome.quote.status, 'needs_merchant_review');

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.ok(calls[0]?.url.endsWith(`/merchants/${MERCHANT}/quotes`));
    assert.equal(calls[0]?.headers['idempotency-key'], 'lab:test:1');
    assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), { inputs: { nights: 2, breakfast: true } });
    assertNoBuyerSideEffects(calls);
  });

  it('surfaces missing inputs rather than guessing them', async () => {
    const { calls, fetcher } = recorder(() => ({
      status: 200,
      body: { status: 'missing_inputs', missing: [{ key: 'nights', label: 'Nights', type: 'integer', required: true }], events: [] },
    }));

    const outcome = await runTestResolution(MERCHANT, {}, { fetch: fetcher, idempotencyKey: 'lab:test:2' });
    assert.equal(outcome.kind, 'missing_inputs');
    if (outcome.kind !== 'missing_inputs') return;
    assert.equal(outcome.missing[0]?.key, 'nights');
    assertNoBuyerSideEffects(calls);
  });

  it('surfaces an unresolvable request with its reasons', async () => {
    const { calls, fetcher } = recorder(() => ({
      status: 200,
      body: {
        status: 'unresolvable',
        reasons: [{ code: 'required_offering_unavailable', path: '/offerings/rooms', detail: 'No room matches these requirements' }],
        events: [],
      },
    }));

    const outcome = await runTestResolution(MERCHANT, { nights: 99 }, { fetch: fetcher, idempotencyKey: 'lab:test:3' });
    assert.equal(outcome.kind, 'unresolvable');
    if (outcome.kind !== 'unresolvable') return;
    assert.equal(outcome.reasons[0]?.code, 'required_offering_unavailable');
    assert.equal(outcome.reasons[0]?.detail, 'No room matches these requirements');
    assert.equal(outcome.reasons[0]?.path, '/offerings/rooms');
    assertNoBuyerSideEffects(calls);
  });

  it('reports a server failure without inventing a result', async () => {
    const { fetcher } = recorder(() => ({
      status: 404,
      body: { error: { code: 'PUBLISHED_CONTRACT_NOT_FOUND', message: 'No authoritative published Core Contract exists for this merchant' } },
    }));

    const outcome = await runTestResolution(MERCHANT, { nights: 2 }, { fetch: fetcher, idempotencyKey: 'lab:test:4' });
    assert.equal(outcome.kind, 'failed');
    if (outcome.kind !== 'failed') return;
    assert.match(outcome.message, /published Core Contract/);
  });
});

describe('the needs_merchant_review state', () => {
  it('is projected for display without recomputing anything', () => {
    const summary = summarizeQuote(reviewQuote());

    assert.equal(summary.approval_state, 'needs_merchant_review');
    assert.equal(summary.approval_required, true);
    assert.equal(summary.quote_id, 'quote:lab-1');
    assert.equal(summary.contract_id, 'oc:lab-hotel:stay');
    assert.equal(summary.contract_version, 7);
    assert.equal(summary.expires_at, '2026-08-20T10:15:00.000Z');
    assert.deepEqual(summary.requirements, [['nights', '2'], ['breakfast', 'Yes']]);

    // The price is carried through verbatim from Core.
    assert.equal(summary.total_amount_minor, 36_500);
    assert.equal(summary.currency, 'USD');
    assert.equal(formatMinor(summary.total_amount_minor, summary.currency), '$365.00');

    // Constraints and rules come from the contract, in contract order.
    assert.deepEqual(summary.lines[0]?.applied_rules, ['rule_room_rate', 'rule_required_room']);
    assert.deepEqual(summary.lines[0]?.quantity_inputs, ['nights']);
    assert.equal(summary.lines[0]?.offering_id, 'room_standard');
  });

  it('reports an issued Quote as no longer requiring approval', () => {
    const summary = summarizeQuote(reviewQuote({ status: 'issued' }));
    assert.equal(summary.approval_state, 'issued');
    assert.equal(summary.approval_required, false);
  });
});

describe('merchant approval', () => {
  it('moves the Quote from needs_merchant_review to issued', async () => {
    const issued = reviewQuote({ status: 'issued' });
    const { calls, fetcher } = recorder(() => ({
      status: 200,
      body: { quote: issued, event: { type: 'quote_approved', quote_id: issued.quote_id }, replayed: false },
    }));

    const outcome = await approveTestQuote(MERCHANT, 'quote:lab-1', 'admin-secret', {
      fetch: fetcher,
      idempotencyKey: 'lab:approve:1',
    });

    assert.equal(outcome.kind, 'approved');
    if (outcome.kind !== 'approved') return;
    assert.equal(outcome.quote.status, 'issued');
    assert.equal(outcome.replayed, false);

    assert.equal(calls.length, 1);
    assert.ok(calls[0]?.url.endsWith('/quotes/quote%3Alab-1/approve'));
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.headers.authorization, 'Bearer admin-secret');
    assert.equal(calls[0]?.headers['idempotency-key'], 'lab:approve:1');
    assert.equal(calls[0]?.body, '{}');
  });

  it('creates no Mandate, no Session and no buyer authorization', async () => {
    const { calls, fetcher } = recorder(() => ({
      status: 200,
      body: { quote: reviewQuote({ status: 'issued' }), event: { type: 'quote_approved' }, replayed: false },
    }));

    await approveTestQuote(MERCHANT, 'quote:lab-1', 'admin-secret', {
      fetch: fetcher,
      idempotencyKey: 'lab:approve:2',
    });

    assertNoBuyerSideEffects(calls);
    // Approval is exactly one request. Anything more would mean this surface
    // is doing something beyond granting merchant authority.
    assert.equal(calls.length, 1);
  });

  it('refuses to approve without an administrator password, and makes no request', async () => {
    const { calls, fetcher } = recorder(() => ({ status: 200, body: {} }));
    const outcome = await approveTestQuote(MERCHANT, 'quote:lab-1', '', {
      fetch: fetcher,
      idempotencyKey: 'lab:approve:3',
    });

    assert.equal(outcome.kind, 'failed');
    assert.equal(calls.length, 0);
  });

  it('surfaces a refused approval rather than reporting success', async () => {
    const { fetcher } = recorder(() => ({
      status: 409,
      body: { error: { code: 'QUOTE_NOT_AWAITING_REVIEW', message: 'Only a Quote awaiting merchant review can be approved; this Quote is issued' } },
    }));

    const outcome = await approveTestQuote(MERCHANT, 'quote:lab-1', 'admin-secret', {
      fetch: fetcher,
      idempotencyKey: 'lab:approve:4',
    });

    assert.equal(outcome.kind, 'failed');
    if (outcome.kind !== 'failed') return;
    assert.match(outcome.message, /awaiting merchant review/);
  });

  it('surfaces a rejected administrator password', async () => {
    const { fetcher } = recorder(() => ({
      status: 401,
      body: { error: { code: 'ADMIN_AUTH_REQUIRED', message: 'Valid OpenCommerce administrator authorization is required' } },
    }));

    const outcome = await approveTestQuote(MERCHANT, 'quote:lab-1', 'wrong', {
      fetch: fetcher,
      idempotencyKey: 'lab:approve:5',
    });

    assert.equal(outcome.kind, 'failed');
    if (outcome.kind !== 'failed') return;
    assert.match(outcome.message, /administrator authorization/);
  });
});

describe('requirement fields from either source', () => {
  const CORE_INPUTS = [
    { key: 'nights', label: 'Nights', type: 'integer', required: true, min: 1, max: 30, prompt: 'How many nights?' },
    { key: 'breakfast', label: 'Breakfast', type: 'boolean' },
    { key: 'room_style', label: 'Room style', type: 'select', options: ['garden', 'city'] },
    { key: 'notes', label: 'Notes', type: 'text' },
  ] as const;

  it('projects a browser-local flow onto the neutral shape', () => {
    assert.deepEqual(fieldsFromFlowVariables(VARIABLES), [
      { key: 'nights', label: 'Nights', kind: 'integer', required: true, prompt: 'How many nights?' },
      { key: 'breakfast', label: 'Breakfast', kind: 'boolean', required: false, prompt: 'Add breakfast?' },
      { key: 'room_style', label: 'Room style', kind: 'select', required: false, options: ['garden', 'city'], prompt: 'Which room?' },
    ]);
  });

  it('projects published Core inputs onto the same shape', () => {
    assert.deepEqual(fieldsFromCoreInputs(CORE_INPUTS), [
      { key: 'nights', label: 'Nights', kind: 'integer', required: true, prompt: 'How many nights?' },
      { key: 'breakfast', label: 'Breakfast', kind: 'boolean', required: false },
      { key: 'room_style', label: 'Room style', kind: 'select', required: false, options: ['garden', 'city'] },
      { key: 'notes', label: 'Notes', kind: 'text', required: false },
    ]);
  });

  it('coerces identically whichever source the merchant arrived from', () => {
    const form = { nights: '2', breakfast: 'true', room_style: 'garden' };
    assert.deepEqual(
      coerceTestInputs(fieldsFromCoreInputs(CORE_INPUTS), form),
      coerceFlowInputs(VARIABLES, form),
    );
  });

  it('carries a text requirement through as a string', () => {
    assert.deepEqual(
      coerceTestInputs(fieldsFromCoreInputs(CORE_INPUTS), { notes: 'late arrival' }),
      { notes: 'late arrival' },
    );
  });
});

describe('published Core identity', () => {
  const contract = {
    schema_version: 'opencommerce.contract.v0',
    contract_id: 'oc:lab-hotel:stay',
    merchant_id: MERCHANT,
    version: 41,
    status: 'published',
    contract_hash: `sha256:${'b'.repeat(64)}`,
    offerings: { types: [], items: [{ id: 'room_standard', type: 'rooms', values: {} }] },
    inputs: [{ key: 'nights', label: 'Nights', type: 'integer', required: true, prompt: 'How many nights?' }],
    pricing: [],
    rules: [],
    policies: [],
    tax_treatment: { mode: 'exclusive' },
    quote_ttl: { seconds: 900 },
    metadata: { merchant_name: 'Lab Hotel', legacy_flow_label: 'Stay' },
    trust: [],
    created_at: '2026-08-05T10:00:00.000Z',
  } as unknown as CommerceContractV0;

  it('describes a merchant a browser has never seen before', () => {
    const identity = describePublishedContract(contract);
    assert.equal(identity.merchant_id, MERCHANT);
    assert.equal(identity.merchant_name, 'Lab Hotel');
    assert.equal(identity.contract_id, 'oc:lab-hotel:stay');
    assert.equal(identity.version, 41);
    assert.equal(identity.flow_label, 'Stay');
    assert.equal(identity.offering_count, 1);
    assert.equal(identity.quote_ttl_seconds, 900);
    assert.deepEqual(identity.fields, [
      { key: 'nights', label: 'Nights', kind: 'integer', required: true, prompt: 'How many nights?' },
    ]);
  });

  it('falls back to the merchant id when no display name was projected', () => {
    const anonymous = { ...contract, metadata: {} } as unknown as CommerceContractV0;
    const identity = describePublishedContract(anonymous);
    assert.equal(identity.merchant_name, MERCHANT);
    assert.equal(identity.flow_label, null);
  });

  it('exposes no draft-authoring capability, so nothing here can overwrite a publication', () => {
    const identity = describePublishedContract(contract);
    // The projection is read-only by construction: it carries identity and
    // requirement fields, and no offering write surface.
    assert.deepEqual(
      Object.keys(identity).sort(),
      [
        'contract_hash', 'contract_id', 'fields', 'flow_label', 'merchant_id',
        'merchant_name', 'offering_count', 'quote_ttl_seconds', 'version',
      ],
    );
  });
});

describe('the full merchant lab round trip', () => {
  it('resolves, reviews and approves without ever leaving merchant authority', async () => {
    const review = reviewQuote();
    const { calls, fetcher } = recorder((call) => {
      if (call.url.endsWith('/approve')) {
        return {
          status: 200,
          body: { quote: { ...review, status: 'issued' }, event: { type: 'quote_approved' }, replayed: false },
        };
      }
      return { status: 200, body: { status: 'created', quote: review, events: [] } };
    });

    const resolved = await runTestResolution(MERCHANT, { nights: 2, breakfast: true }, {
      fetch: fetcher,
      idempotencyKey: 'lab:round:1',
    });
    assert.equal(resolved.kind, 'resolved');
    if (resolved.kind !== 'resolved') return;
    assert.equal(summarizeQuote(resolved.quote).approval_required, true);

    const approved = await approveTestQuote(MERCHANT, resolved.quote.quote_id, 'admin-secret', {
      fetch: fetcher,
      idempotencyKey: 'lab:round:2',
    });
    assert.equal(approved.kind, 'approved');
    if (approved.kind !== 'approved') return;
    assert.equal(summarizeQuote(approved.quote).approval_state, 'issued');
    assert.equal(summarizeQuote(approved.quote).approval_required, false);

    // Two requests total: resolve, then approve. No Session, no Mandate.
    assert.equal(calls.length, 2);
    assertNoBuyerSideEffects(calls);
  });
});
