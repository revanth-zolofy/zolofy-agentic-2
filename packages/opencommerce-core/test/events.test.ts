import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createEvent } from '../src/events/factory.ts';
import { EVENT_TYPES, isEventType, type EventType } from '../src/events/types.ts';
import { ContractValidationError } from '../src/errors.ts';
import { resolve } from '../src/resolver/resolve.ts';
import { createQuote } from '../src/quote/factory.ts';
import { applyQuoteEdits } from '../src/quote/edit.ts';
import { InMemoryEventRepository, InMemoryQuoteRepository } from './helpers/in-memory-repositories.ts';
import { hashedLodgingContract } from './fixtures/synthetic.ts';

const NOW = Date.UTC(2026, 2, 1, 0, 0, 0);
const MERCHANT = 'mrc_synthetic_lodging';

function event(overrides: Partial<Parameters<typeof createEvent>[0]> = {}) {
  return createEvent({
    eventId: 'evt_0001',
    merchantId: MERCHANT,
    type: 'intent_received',
    now: NOW,
    idempotencyKey: 'idem_0001',
    ...overrides,
  });
}

describe('event types', () => {
  it('declares the required lifecycle vocabulary', () => {
    const required: EventType[] = [
      'intent_received',
      'inputs_updated',
      'resolution_started',
      'resolution_failed',
      'quote_created',
      'merchant_review_requested',
      'quote_edited',
      'quote_approved',
      'quote_rejected',
    ];
    for (const type of required) assert.ok(EVENT_TYPES.includes(type), type);
  });

  it('rejects an unknown type', () => {
    assert.equal(isEventType('exploded'), false);
    assert.throws(() => event({ type: 'exploded' as EventType }), ContractValidationError);
  });
});

describe('event construction', () => {
  it('derives occurred_at from the injected now', () => {
    assert.equal(event().occurred_at, '2026-03-01T00:00:00.000Z');
  });

  it('requires a merchant id', () => {
    assert.throws(() => event({ merchantId: '' }), ContractValidationError);
  });

  it('requires an event id', () => {
    assert.throws(() => event({ eventId: '' }), ContractValidationError);
  });

  it('requires an idempotency key', () => {
    assert.throws(() => event({ idempotencyKey: '' }), ContractValidationError);
  });

  it('requires an integer clock', () => {
    assert.throws(() => event({ now: 1.5 }), ContractValidationError);
    assert.throws(() => event({ now: -1 }), ContractValidationError);
  });

  it('omits quote_id when there is no quote yet', () => {
    assert.equal('quote_id' in event(), false);
  });

  it('carries quote_id once a quote exists', () => {
    assert.equal(event({ quoteId: 'qte_1', type: 'quote_created' }).quote_id, 'qte_1');
  });

  it('requires exact Mandate lifecycle correlation only on Mandate events', () => {
    assert.throws(
      () => event({ type: 'mandate_revoked', mandateId: 'mandate:1', sessionId: 'session:1' }),
      ContractValidationError,
    );
    assert.throws(
      () => event({ type: 'quote_created', quoteId: 'quote:1', mandateId: 'mandate:1' }),
      ContractValidationError,
    );
    assert.equal(event({
      type: 'mandate_revoked',
      quoteId: 'quote:1',
      sessionId: 'session:1',
      mandateId: 'mandate:1',
    }).mandate_id, 'mandate:1');
  });

  it('requires full Mandate correlation on every execution event', () => {
    const executionTypes: readonly EventType[] = [
      'execution_requested',
      'execution_succeeded',
      'execution_failed',
      'execution_in_doubt',
      'execution_recovered',
    ];
    for (const type of executionTypes) {
      assert.ok(EVENT_TYPES.includes(type), type);
      // Missing quote correlation fails closed.
      assert.throws(
        () => event({ type, mandateId: 'mandate:1', sessionId: 'session:1' }),
        ContractValidationError,
        type,
      );
      // Missing mandate correlation fails closed.
      assert.throws(
        () => event({ type, quoteId: 'quote:1', sessionId: 'session:1' }),
        ContractValidationError,
        type,
      );
      const built = event({
        type,
        quoteId: 'quote:1',
        sessionId: 'session:1',
        mandateId: 'mandate:1',
      });
      assert.equal(built.mandate_id, 'mandate:1');
      assert.equal(built.session_id, 'session:1');
      assert.equal(built.quote_id, 'quote:1');
    }
  });

  it('rejects a hostile payload', () => {
    assert.throws(
      () => event({ payload: JSON.parse('{"__proto__":{"admin":true}}') }),
      ContractValidationError,
    );
    assert.throws(() => event({ payload: { amount: 1.5 } }), ContractValidationError);
  });

  it('is frozen', () => {
    const created = event();
    assert.equal(Object.isFrozen(created), true);
  });
});

describe('append-only log with idempotency', () => {
  it('appends an event under a merchant', async () => {
    const repository = new InMemoryEventRepository();
    const result = await repository.appendEvent(MERCHANT, event(), 'idem_0001');
    assert.equal(result.appended, true);
    assert.equal((await repository.listEvents(MERCHANT)).length, 1);
  });

  it('treats a duplicate idempotency key as a no-op', async () => {
    const repository = new InMemoryEventRepository();
    await repository.appendEvent(MERCHANT, event(), 'idem_dup');
    const second = await repository.appendEvent(
      MERCHANT,
      event({ eventId: 'evt_0002' }),
      'idem_dup',
    );

    assert.equal(second.appended, false);
    // the originally stored event is returned, not the new one
    assert.equal(second.event.event_id, 'evt_0001');
    assert.equal((await repository.listEvents(MERCHANT)).length, 1);
  });

  it('appends distinct keys separately', async () => {
    const repository = new InMemoryEventRepository();
    await repository.appendEvent(MERCHANT, event(), 'idem_a');
    await repository.appendEvent(MERCHANT, event({ eventId: 'evt_0002' }), 'idem_b');
    assert.equal((await repository.listEvents(MERCHANT)).length, 2);
  });

  it('requires an idempotency key at the port boundary', async () => {
    const repository = new InMemoryEventRepository();
    await assert.rejects(() => repository.appendEvent(MERCHANT, event(), ''));
  });

  it('requires a merchant id at the port boundary', async () => {
    const repository = new InMemoryEventRepository();
    await assert.rejects(() => repository.appendEvent('', event(), 'idem_x'));
  });

  it('scopes idempotency and reads per merchant', async () => {
    const repository = new InMemoryEventRepository();
    const other = 'mrc_other';
    await repository.appendEvent(MERCHANT, event(), 'shared_key');
    await repository.appendEvent(
      other,
      event({ merchantId: other, eventId: 'evt_other' }),
      'shared_key',
    );

    assert.equal((await repository.listEvents(MERCHANT)).length, 1);
    assert.equal((await repository.listEvents(other)).length, 1);
    assert.equal((await repository.listEvents(MERCHANT))[0]?.event_id, 'evt_0001');
    assert.equal((await repository.listEvents(other))[0]?.event_id, 'evt_other');
  });

  it('refuses an event belonging to another merchant', async () => {
    const repository = new InMemoryEventRepository();
    await assert.rejects(() => repository.appendEvent('mrc_other', event(), 'idem_z'));
  });

  it('filters by quote', async () => {
    const repository = new InMemoryEventRepository();
    await repository.appendEvent(MERCHANT, event(), 'k1');
    await repository.appendEvent(
      MERCHANT,
      event({ eventId: 'evt_q', quoteId: 'qte_1', type: 'quote_created' }),
      'k2',
    );
    const scoped = await repository.listEvents(MERCHANT, 'qte_1');
    assert.equal(scoped.length, 1);
    assert.equal(scoped[0]?.event_id, 'evt_q');
  });
});

describe('edit events preserve the full diff', () => {
  it('stores before/after per changed path', async () => {
    const contract = await hashedLodgingContract();
    const resolution = resolve(contract, { nights: 3 });
    assert.equal(resolution.status, 'resolved');
    if (resolution.status !== 'resolved') return;

    const created = createQuote(resolution.result, { quoteId: 'qte_edit', now: NOW });
    const lineId = created.line_items[0]!.line_id;
    const { quote: edited, diff } = applyQuoteEdits(created, [
      { type: 'set_line_item_amount', line_id: lineId, amount_minor: 18_000, reason: 'agreed discount' },
    ]);

    const repository = new InMemoryEventRepository();
    const stored = await repository.appendEvent(
      MERCHANT,
      createEvent({
        eventId: 'evt_edit',
        merchantId: MERCHANT,
        quoteId: edited.quote_id,
        type: 'quote_edited',
        payload: { changes: diff },
        now: NOW,
        idempotencyKey: 'idem_edit',
      }),
      'idem_edit',
    );

    const changes = stored.event.payload['changes'] as typeof diff;
    assert.equal(changes.length, 2);
    assert.deepEqual(
      changes.map((c) => c.path),
      ['/line_items/0/amount/amount_minor', '/total/amount_minor'],
    );
    assert.equal(changes[0]?.before, 21_000);
    assert.equal(changes[0]?.after, 18_000);
    assert.equal(changes[0]?.reason, 'agreed discount');
    assert.equal(changes[1]?.before, 21_000);
    assert.equal(changes[1]?.after, 18_000);
  });
});

describe('quote repository tenant scoping', () => {
  it('reads only within the acting merchant', async () => {
    const contract = await hashedLodgingContract();
    const resolution = resolve(contract, { nights: 1 });
    if (resolution.status !== 'resolved') throw new Error('expected resolved');
    const created = createQuote(resolution.result, { quoteId: 'qte_scope', now: NOW });

    const repository = new InMemoryQuoteRepository();
    await repository.putQuote(MERCHANT, created);

    assert.ok(await repository.getQuote(MERCHANT, 'qte_scope'));
    assert.equal(await repository.getQuote('mrc_other', 'qte_scope'), null);
    assert.equal((await repository.listQuotes('mrc_other')).length, 0);
  });

  it('refuses to store a quote under the wrong merchant', async () => {
    const contract = await hashedLodgingContract();
    const resolution = resolve(contract, { nights: 1 });
    if (resolution.status !== 'resolved') throw new Error('expected resolved');
    const created = createQuote(resolution.result, { quoteId: 'qte_wrong', now: NOW });
    const repository = new InMemoryQuoteRepository();
    await assert.rejects(() => repository.putQuote('mrc_other', created));
  });

  it('refuses to overwrite an immutable stored quote', async () => {
    const contract = await hashedLodgingContract();
    const resolution = resolve(contract, { nights: 1 });
    if (resolution.status !== 'resolved') throw new Error('expected resolved');
    const issued = createQuote(resolution.result, {
      quoteId: 'qte_frozen',
      now: NOW,
      status: 'issued',
    });
    const repository = new InMemoryQuoteRepository();
    await repository.putQuote(MERCHANT, issued);
    await assert.rejects(() => repository.putQuote(MERCHANT, { ...issued, status: 'draft' }));
  });
});
