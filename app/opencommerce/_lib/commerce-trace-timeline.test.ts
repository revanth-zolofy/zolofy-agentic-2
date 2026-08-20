/**
 * Commerce Trace projection.
 *
 * The trail must be built from real events only, must keep the authorities
 * distinct, and must never present spent or lapsed authority as usable.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CommerceEvent, MandateRecord } from '../../../packages/opencommerce-core/src/index';
import { buildTraceNodes, effectiveMandateStatus } from '../_components/commerce-trace-timeline';

const SESSION = 'session:trace-1';
const QUOTE = 'quote:trace-1';
const MANDATE = 'mandate:trace-1';

let clock = 1_800_000_000_000;

function event(type: CommerceEvent['type'], extra: Partial<CommerceEvent> = {}): CommerceEvent {
  clock += 1_000;
  return {
    event_id: `evt:${type}:${clock}`,
    merchant_id: 'trace-merchant',
    session_id: SESSION,
    quote_id: QUOTE,
    type,
    payload: {},
    occurred_at: new Date(clock).toISOString(),
    idempotency_key: `key:${type}:${clock}`,
    ...extra,
  } as CommerceEvent;
}

function mandate(overrides: Partial<MandateRecord> = {}): MandateRecord {
  return {
    body: {
      mandate_id: MANDATE,
      session_id: SESSION,
      merchant_id: 'trace-merchant',
      contract_id: 'oc:trace-merchant:stay',
      contract_version: 3,
      contract_hash: `sha256:${'c'.repeat(64)}`,
      quote_id: QUOTE,
      total: { amount_minor: 36_500, currency: 'USD' },
      issued_at: '2026-08-20T10:00:00.000Z',
      expires_at: '2026-08-20T10:15:00.000Z',
    },
    body_digest: `sha256:${'d'.repeat(64)}`,
    merchant_authorization: 'jwt',
    status: 'active',
    created_at: '2026-08-20T10:00:00.000Z',
    updated_at: '2026-08-20T10:00:00.000Z',
    ...overrides,
  } as MandateRecord;
}

const AUTHORIZED_SPINE: readonly CommerceEvent[] = [
  event('intent_received'),
  event('inputs_updated'),
  event('resolution_started'),
  event('quote_created'),
  event('merchant_review_requested'),
  event('quote_approved'),
  event('quote_accepted'),
  event('mandate_issued', { mandate_id: MANDATE }),
];

const BEFORE_EXPIRY = Date.parse('2026-08-20T10:10:00.000Z');
const AFTER_EXPIRY = Date.parse('2026-08-20T10:20:00.000Z');

function labels(nodes: readonly { label: string }[]): string[] {
  return nodes.map((node) => node.label);
}

describe('trace spine', () => {
  it('marks only the stages real events prove, and never invents one', () => {
    const partial = AUTHORIZED_SPINE.slice(0, 6); // stops at merchant approval
    const nodes = buildTraceNodes(partial, null, BEFORE_EXPIRY);

    const reached = nodes.filter((node) => node.at !== null).map((node) => node.label);
    assert.deepEqual(reached, [
      'Intent received',
      'Requirements structured',
      'Resolution started',
      'Quote created',
      'Merchant review requested',
      'Merchant approved',
    ]);
    // The buyer step exists as a node but is explicitly not reached.
    const buyer = nodes.find((node) => node.label === 'Buyer authorized');
    assert.equal(buyer?.at, null);
  });

  it('keeps merchant approval and buyer authorization as separate authorities', () => {
    const nodes = buildTraceNodes(AUTHORIZED_SPINE, null, BEFORE_EXPIRY);
    const approved = nodes.find((node) => node.label === 'Merchant approved');
    const authorized = nodes.find((node) => node.label === 'Buyer authorized');
    const issued = nodes.find((node) => node.label === 'Mandate issued');

    assert.equal(approved?.authority, 'merchant');
    assert.equal(authorized?.authority, 'buyer');
    assert.equal(issued?.authority, 'mandate');
    assert.notEqual(approved?.at, authorized?.at);
  });
});

describe('authorization is not execution', () => {
  it('states plainly that nothing was dispatched when no execution event exists', () => {
    const nodes = buildTraceNodes(AUTHORIZED_SPINE, mandate(), BEFORE_EXPIRY);
    const none = nodes.find((node) => node.label === 'Execution not attempted');
    assert.ok(none !== undefined, 'an authorized Session with no dispatch must say so');
    assert.equal(none?.authority, 'execution');
    assert.equal(none?.at, null);
    assert.ok(labels(nodes).includes('Mandate active'));
  });

  it('drops that node once an attempt exists', () => {
    const events = [...AUTHORIZED_SPINE, event('execution_requested', { mandate_id: MANDATE })];
    const nodes = buildTraceNodes(events, mandate(), BEFORE_EXPIRY);
    assert.ok(!labels(nodes).includes('Execution not attempted'));
    assert.ok(labels(nodes).includes('Execution attempted'));
  });
});

describe('execution outcomes', () => {
  it('renders attempt and outcome as separate ordered facts', () => {
    const events = [
      ...AUTHORIZED_SPINE,
      event('execution_requested', { mandate_id: MANDATE }),
      event('mandate_consumed', { mandate_id: MANDATE }),
      event('execution_succeeded', { mandate_id: MANDATE }),
    ];
    const nodes = buildTraceNodes(events, mandate({ status: 'consumed' }), BEFORE_EXPIRY);
    const tail = labels(nodes).slice(-3);
    assert.deepEqual(tail, ['Execution attempted', 'Mandate consumed', 'Execution succeeded']);
  });

  it('never reports a failure as a success, and leaves the mandate usable', () => {
    const events = [
      ...AUTHORIZED_SPINE,
      event('execution_requested', { mandate_id: MANDATE }),
      event('execution_failed', { mandate_id: MANDATE }),
    ];
    const nodes = buildTraceNodes(events, mandate(), BEFORE_EXPIRY);
    const shown = labels(nodes);
    assert.ok(shown.includes('Execution failed'));
    assert.ok(!shown.includes('Execution succeeded'));
    // A definite failure does not spend the authority.
    assert.ok(shown.includes('Mandate active'));
  });

  it('shows an in-doubt attempt as unresolved rather than either outcome', () => {
    const events = [
      ...AUTHORIZED_SPINE,
      event('execution_requested', { mandate_id: MANDATE }),
      event('execution_in_doubt', { mandate_id: MANDATE }),
    ];
    const shown = labels(buildTraceNodes(events, mandate(), BEFORE_EXPIRY));
    assert.ok(shown.includes('Execution in doubt'));
    assert.ok(!shown.includes('Execution succeeded'));
    assert.ok(!shown.includes('Execution failed'));
  });

  it('keeps a retry and its recovery as distinct facts rather than collapsing them', () => {
    // Reconciling to succeeded consumes the Mandate, so mandate_consumed
    // lands before the recovery event, exactly as the service appends them.
    const events = [
      ...AUTHORIZED_SPINE,
      event('execution_requested', { mandate_id: MANDATE }),
      event('execution_in_doubt', { mandate_id: MANDATE }),
      event('mandate_consumed', { mandate_id: MANDATE }),
      event('execution_recovered', { mandate_id: MANDATE }),
    ];
    const tail = labels(buildTraceNodes(events, mandate({ status: 'consumed' }), BEFORE_EXPIRY)).slice(-4);
    assert.deepEqual(tail, [
      'Execution attempted', 'Execution in doubt', 'Mandate consumed', 'Execution recovered',
    ]);
  });
});

describe('mandate state is never overstated', () => {
  it('does not repeat a terminal event as a derived current-state node', () => {
    const events = [
      ...AUTHORIZED_SPINE,
      event('execution_requested', { mandate_id: MANDATE }),
      event('mandate_consumed', { mandate_id: MANDATE }),
      event('execution_succeeded', { mandate_id: MANDATE }),
    ];
    const shown = labels(buildTraceNodes(events, mandate({ status: 'consumed' }), BEFORE_EXPIRY));
    assert.equal(shown.filter((label) => label === 'Mandate consumed').length, 1);
    assert.ok(!shown.includes('Mandate active'), 'a consumed Mandate must never read as active');
  });

  it('never shows a consumed mandate as active', () => {
    const shown = labels(buildTraceNodes(AUTHORIZED_SPINE, mandate({ status: 'consumed' }), BEFORE_EXPIRY));
    assert.ok(!shown.includes('Mandate active'));
  });

  it('surfaces a lapsed mandate even when storage still says active', () => {
    // Expiry is derived, so a Mandate past its TTL remains `active` in storage
    // until some operation lazily expires it.
    const stored = mandate();
    assert.equal(stored.status, 'active');
    assert.equal(effectiveMandateStatus(stored, AFTER_EXPIRY), 'lapsed');

    const shown = labels(buildTraceNodes(AUTHORIZED_SPINE, stored, AFTER_EXPIRY));
    assert.ok(shown.includes('Mandate lapsed'));
    assert.ok(!shown.includes('Mandate active'), 'a lapsed Mandate must never read as usable');
  });

  it('still reads as active before expiry', () => {
    assert.equal(effectiveMandateStatus(mandate(), BEFORE_EXPIRY), 'active');
    assert.ok(labels(buildTraceNodes(AUTHORIZED_SPINE, mandate(), BEFORE_EXPIRY)).includes('Mandate active'));
  });

  it('reports revoked and expired verbatim, never as lapsed or active', () => {
    for (const status of ['revoked', 'expired'] as const) {
      assert.equal(effectiveMandateStatus(mandate({ status }), AFTER_EXPIRY), status);
    }
  });
});

describe('unresolved sessions', () => {
  it('records a failed resolution where it happened', () => {
    const events = [
      event('intent_received'),
      event('inputs_updated'),
      event('resolution_started'),
      event('resolution_failed'),
    ];
    const shown = labels(buildTraceNodes(events, null, BEFORE_EXPIRY));
    assert.ok(shown.includes('Resolution failed'));
    assert.ok(!shown.includes('Execution not attempted'), 'no Mandate means no execution claim');
  });

  it('records a merchant rejection', () => {
    const events = [...AUTHORIZED_SPINE.slice(0, 5), event('quote_rejected')];
    assert.ok(labels(buildTraceNodes(events, null, BEFORE_EXPIRY)).includes('Offer rejected'));
  });
});
