import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  OpenCommerceService,
  acceptQuote,
  createEvent,
  type CommerceContractV0,
} from '../../../packages/opencommerce-core/src/index';
import { toCommerceContractV0, type CoreAdapterReview } from '../_lib/core-adapter';
import type { CommerceContract, FieldProvenance } from '../_lib/types';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import {
  PostgresContractRepository,
  PostgresEventRepository,
  PostgresQuoteRepository,
} from './postgres-repositories';
import { operationFingerprint, runCoreTransaction, runDurableCoreTransaction } from './unit-of-work';

const databaseUrl = process.env.OPENCOMMERCE_TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('OPENCOMMERCE_TEST_DATABASE_URL is required');

const extracted = (reviewStatus: FieldProvenance['reviewStatus']): FieldProvenance => ({
  sourceUrl: 'https://example.test/rates',
  sourceTitle: 'Rates',
  sourceExcerpt: 'Room from USD 145.25 per night',
  confidence: 'medium',
  reviewStatus,
  provider: 'firecrawl',
  extractedAt: '2026-08-04T09:00:00.000Z',
  contentHash: 'page_hash',
});

function legacyContract(version = 7): CommerceContract {
  return {
    merchantSlug: 'demo-hotel',
    channel: 'published',
    version,
    updatedAt: `2026-08-04T10:${String(version).padStart(2, '0')}:00.000Z`,
    publishedAt: `2026-08-04T10:${String(version).padStart(2, '0')}:00.000Z`,
    merchant: {
      slug: 'demo-hotel',
      name: 'Demo Hotel',
      websiteUrl: 'https://example.test',
      location: 'Dubai',
      currency: 'USD',
      tagline: 'Synthetic fixture only',
      disclaimer: 'Synthetic fixture only',
      source: 'website_import',
      createdAt: '2026-08-04T08:00:00.000Z',
      namespaces: { sessions: 'ses_demo', traces: 'trc_demo' },
      offeringTypes: [{
        key: 'rooms',
        label: 'Rooms',
        labelSingular: 'Room',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'base_rate', label: 'Base rate', type: 'money', required: true },
        ],
        listColumns: ['name', 'base_rate'],
      }],
      flows: [{
        key: 'stay',
        label: 'Book a stay',
        description: 'Resolve one room for an exact number of nights.',
        samplePrompts: ['Three nights'],
        variables: [{
          key: 'nights',
          label: 'Nights',
          type: 'number',
          required: true,
          min: 1,
          max: 30,
          question: 'How many nights?',
        }],
        slots: [{
          key: 'room',
          label: 'Room',
          offeringType: 'rooms',
          required: true,
          prefer: [{ field: 'base_rate', direction: 'asc' }],
          price: { field: 'base_rate', multiplyBy: ['nights'], unitNote: '/ night' },
        }],
        handoff: { label: 'Request booking', note: 'Synthetic only' },
      }],
      provenance: { currency: extracted('confirmed') },
    },
    offerings: [{
      id: 'room_standard',
      type: 'rooms',
      status: 'active',
      values: { name: 'Standard room', base_rate: 145.25 + version / 100 },
      provenance: {
        name: extracted('confirmed'),
        base_rate: extracted('confirmed'),
      },
    }],
  };
}

const review: CoreAdapterReview = {
  currency: 'confirmed',
  generated_projection: 'confirmed',
  reviewed_at: '2026-08-04T10:30:00.000Z',
};

async function contract(version = 7): Promise<CommerceContractV0> {
  return toCommerceContractV0(legacyContract(version), {
    flowKey: 'stay',
    quoteTtlSeconds: 900,
    review,
  });
}

const sql = createOpenCommerceDatabase(databaseUrl, { max: 8 });

async function publishContract(version = 7, operation = `publish:v${version}`) {
  const draft = await contract(version);
  return runCoreTransaction(sql, draft.merchant_id, operation, async ({ contracts }) => {
    await contracts.putDraft(draft.merchant_id, draft);
    return contracts.publish(draft.merchant_id, draft.contract_id);
  });
}

async function createPersistedQuote(
  operationKey: string,
  quoteId: string,
  version = 7,
) {
  const published = await publishContract(version, `${operationKey}:publish`);
  return runCoreTransaction(sql, published.merchant_id, operationKey, ({ service }) =>
    service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 2 },
      quoteId,
      now: Date.parse('2026-08-04T11:00:00.000Z'),
      operationKey,
    }));
}

before(async () => {
  await applyOpenCommerceMigrations(sql);
});

beforeEach(async () => {
  await sql`TRUNCATE opencommerce_operations, opencommerce_events, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
});

after(async () => {
  await sql.end();
});

describe('PR5 PostgreSQL persistence', { concurrency: false }, () => {
  it('applies migrations idempotently and persists a hash-verified Contract across connections', async () => {
    await applyOpenCommerceMigrations(sql);
    const draft = await contract();

    await runCoreTransaction(sql, draft.merchant_id, 'publish:initial', async ({ contracts }) => {
      await contracts.putDraft(draft.merchant_id, draft);
      await contracts.publish(draft.merchant_id, draft.contract_id);
    });

    const second = createOpenCommerceDatabase(databaseUrl, { max: 1 });
    try {
      const contracts = new PostgresContractRepository(second);
      const stored = await contracts.getContract(draft.merchant_id, draft.contract_id);
      assert.equal(stored?.version, draft.version);
      assert.equal(stored?.status, 'published');
      assert.equal(stored?.contract_hash, draft.contract_hash);
      assert.equal(await contracts.getContract('other-merchant', draft.contract_id), null);
    } finally {
      await second.end();
    }
  });

  it('atomically archives the prior publication and returns the latest Contract version', async () => {
    const first = await contract(7);
    const second = await contract(8);
    await runCoreTransaction(sql, first.merchant_id, 'publish:v7', async ({ contracts }) => {
      await contracts.putDraft(first.merchant_id, first);
      await contracts.publish(first.merchant_id, first.contract_id);
    });
    await runCoreTransaction(sql, second.merchant_id, 'publish:v8', async ({ contracts }) => {
      await contracts.putDraft(second.merchant_id, second);
      await contracts.publish(second.merchant_id, second.contract_id);
    });

    const repository = new PostgresContractRepository(sql);
    assert.equal((await repository.getContract(second.merchant_id, second.contract_id))?.version, 8);
    assert.equal((await repository.getPublishedContract(second.merchant_id))?.version, 8);
    const rows = await sql<{ version: number; status: string }[]>`
      SELECT version, status
      FROM opencommerce_contracts
      WHERE merchant_id = ${second.merchant_id}
      ORDER BY version
    `;
    assert.deepEqual([...rows], [
      { version: 7, status: 'archived' },
      { version: 8, status: 'published' },
    ]);
  });

  it('rolls back the entire publication version transition on failure', async () => {
    await publishContract(7, 'publish:rollback-v7');
    const next = await contract(8);
    await assert.rejects(
      runCoreTransaction(sql, next.merchant_id, 'publish:rollback-v8', async ({ contracts }) => {
        await contracts.putDraft(next.merchant_id, next);
        await contracts.publish(next.merchant_id, next.contract_id);
        throw new Error('injected publication failure');
      }),
      /injected publication failure/,
    );
    const repository = new PostgresContractRepository(sql);
    assert.equal((await repository.getPublishedContract(next.merchant_id))?.version, 7);
    assert.equal((await repository.getContract(next.merchant_id, next.contract_id))?.version, 7);
  });

  it('fails closed when stored Contract content is corrupted', async () => {
    const draft = await contract();
    await runCoreTransaction(sql, draft.merchant_id, 'publish:tamper', async ({ contracts }) => {
      await contracts.putDraft(draft.merchant_id, draft);
      await contracts.publish(draft.merchant_id, draft.contract_id);
    });
    await sql`ALTER TABLE opencommerce_contracts DISABLE TRIGGER opencommerce_contracts_guard_update`;
    try {
      await sql`
        UPDATE opencommerce_contracts
        SET document = jsonb_set(
          document,
          '{offerings,items,0,values,base_rate,amount_minor}',
          to_jsonb(((document #>> '{offerings,items,0,values,base_rate,amount_minor}')::bigint) + 1),
          false
        )
        WHERE merchant_id = ${draft.merchant_id}
          AND contract_id = ${draft.contract_id}
          AND version = ${draft.version}
      `;
    } finally {
      await sql`ALTER TABLE opencommerce_contracts ENABLE TRIGGER opencommerce_contracts_guard_update`;
    }
    const repository = new PostgresContractRepository(sql);
    await assert.rejects(
      repository.getPublishedContract(draft.merchant_id),
      /failed Core validation|hash verification/i,
    );
  });

  it('atomically creates a version/hash-bound Quote and three ordered Events', async () => {
    const result = await createPersistedQuote('create:durable', 'quote:durable');
    assert.equal(result.status, 'created');
    if (result.status !== 'created') return;
    assert.equal(result.quote.status, 'needs_merchant_review');
    assert.equal(result.events.length, 3);
    assert.deepEqual(result.events.map((event) => event.type), [
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
    ]);

    const second = createOpenCommerceDatabase(databaseUrl, { max: 1 });
    try {
      const contracts = new PostgresContractRepository(second);
      const quotes = new PostgresQuoteRepository(second, contracts);
      const events = new PostgresEventRepository(second);
      const stored = await quotes.getQuote(result.quote.merchant_id, result.quote.quote_id);
      assert.equal(stored?.contract_version, result.quote.contract_version);
      assert.equal(stored?.contract_hash, result.quote.contract_hash);
      assert.equal(
        (await contracts.getExactContractVersion(
          result.quote.merchant_id,
          result.quote.contract_id,
          result.quote.contract_version,
          result.quote.contract_hash,
        ))?.contract_hash,
        result.quote.contract_hash,
      );
      assert.equal((await events.listEvents(result.quote.merchant_id)).length, 3);
      assert.equal(await quotes.getQuote('other-merchant', result.quote.quote_id), null);
      assert.deepEqual(await events.listEvents('other-merchant', result.quote.quote_id), []);
    } finally {
      await second.end();
    }
  });

  it('atomically edits an editable Quote and appends quote_edited', async () => {
    const created = await createPersistedQuote('create:edit', 'quote:edit');
    assert.equal(created.status, 'created');
    if (created.status !== 'created') return;
    const line = created.quote.line_items[0];
    assert.ok(line);
    const edited = await runCoreTransaction(sql, 'demo-hotel', 'edit:quote', ({ service }) =>
      service.editDraftQuote({
        merchantId: 'demo-hotel',
        quoteId: created.quote.quote_id,
        edits: [{
          type: 'set_line_item_amount',
          line_id: line.line_id,
          amount_minor: line.amount.amount_minor + 100,
          reason: 'Manual merchant adjustment',
        }],
        now: Date.parse('2026-08-04T11:04:00.000Z'),
        operationKey: 'edit:quote',
      }));
    assert.equal(edited.quote.total.amount_minor, created.quote.total.amount_minor + 100);
    assert.equal(edited.event.type, 'quote_edited');
    const stored = await new PostgresQuoteRepository(sql).getQuote('demo-hotel', 'quote:edit');
    assert.equal(stored?.total.amount_minor, edited.quote.total.amount_minor);
    const events = await new PostgresEventRepository(sql).listEvents('demo-hotel', 'quote:edit');
    assert.equal(events.at(-1)?.type, 'quote_edited');
  });

  it('rolls back the started Event and Quote when an injected post-Quote failure occurs', async () => {
    const published = await publishContract();
    await assert.rejects(
      runDurableCoreTransaction(
        sql,
        published.merchant_id,
        'create:rollback',
        {
          operationType: 'create_quote',
          requestFingerprint: operationFingerprint({ merchant_id: published.merchant_id, inputs: { nights: 2 } }),
          resultType: 'create_draft_quote_result',
          resultReference: (result) => result.status === 'created' ? result.quote.quote_id : null,
        },
        ({ service }) => service.createDraftQuote({
          merchantId: published.merchant_id,
          contractId: published.contract_id,
          inputs: { nights: 2 },
          quoteId: 'quote:rollback',
          now: Date.parse('2026-08-04T11:00:00.000Z'),
          operationKey: 'create:rollback',
        }),
        {
          events: {
            beforeAppend(event) {
              if (event.type === 'quote_created') throw new Error('injected post-Quote failure');
            },
          },
        },
      ),
      /injected post-Quote failure/,
    );
    const counts = await sql<{ quotes: number; events: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_quotes) AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events) AS events,
        (SELECT count(*)::integer FROM opencommerce_operations) AS operations
    `;
    assert.deepEqual(counts[0], { quotes: 0, events: 0, operations: 0 });
  });

  it('serializes concurrent identical operation keys into one logical result', async () => {
    const published = await publishContract();
    const create = () => runDurableCoreTransaction(
      sql,
      published.merchant_id,
      'create:concurrent',
      {
        operationType: 'create_quote',
        requestFingerprint: operationFingerprint({ merchant_id: published.merchant_id, inputs: { nights: 2 } }),
        resultType: 'create_draft_quote_result',
        resultReference: (result) => result.status === 'created' ? result.quote.quote_id : null,
      },
      ({ service }) => service.createDraftQuote({
        merchantId: published.merchant_id,
        contractId: published.contract_id,
        inputs: { nights: 2 },
        quoteId: `quote:${randomUUID()}`,
        now: Date.parse('2026-08-04T11:00:00.000Z'),
        operationKey: 'create:concurrent',
      }),
    );
    const [left, right] = await Promise.all([create(), create()]);
    assert.equal(left.status, 'created');
    assert.equal(right.status, 'created');
    if (left.status !== 'created' || right.status !== 'created') return;
    assert.equal(left.quote.quote_id, right.quote.quote_id);
    const counts = await sql<{ quotes: number; events: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_quotes) AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events) AS events,
        (SELECT count(*)::integer FROM opencommerce_operations) AS operations
    `;
    assert.deepEqual(counts[0], { quotes: 1, events: 3, operations: 1 });
  });

  it('rejects reuse of one operation key against a different Quote', async () => {
    const first = await createPersistedQuote('create:first', 'quote:first');
    assert.equal(first.status, 'created');
    const published = await new PostgresContractRepository(sql).getPublishedContract('demo-hotel');
    assert.ok(published);
    const second = await runCoreTransaction(sql, 'demo-hotel', 'create:second', ({ service }) =>
      service.createDraftQuote({
        merchantId: 'demo-hotel',
        contractId: published.contract_id,
        inputs: { nights: 3 },
        quoteId: 'quote:second',
        now: Date.parse('2026-08-04T11:01:00.000Z'),
        operationKey: 'create:second',
      }));
    assert.equal(second.status, 'created');
    await runCoreTransaction(sql, 'demo-hotel', 'reject:shared', ({ service }) =>
      service.rejectQuote({
        merchantId: 'demo-hotel',
        quoteId: 'quote:first',
        now: Date.parse('2026-08-04T11:02:00.000Z'),
        operationKey: 'reject:shared',
      }));
    await assert.rejects(
      runCoreTransaction(sql, 'demo-hotel', 'reject:shared', ({ service }) =>
        service.rejectQuote({
          merchantId: 'demo-hotel',
          quoteId: 'quote:second',
          now: Date.parse('2026-08-04T11:03:00.000Z'),
          operationKey: 'reject:shared',
        })),
      /already bound to Quote/,
    );
  });

  it('enforces issued commercial immutability while allowing Core terminal transitions', async () => {
    const created = await createPersistedQuote('create:lifecycle', 'quote:lifecycle');
    assert.equal(created.status, 'created');
    if (created.status !== 'created') return;
    const issuedResult = await runCoreTransaction(sql, 'demo-hotel', 'issue:lifecycle', ({ service }) =>
      service.issueQuote({
        merchantId: 'demo-hotel',
        quoteId: created.quote.quote_id,
        now: Date.parse('2026-08-04T11:05:00.000Z'),
        operationKey: 'issue:lifecycle',
      }));
    assert.equal(issuedResult.quote.status, 'issued');

    const repository = new PostgresQuoteRepository(sql, new PostgresContractRepository(sql));
    const firstLine = issuedResult.quote.line_items[0];
    assert.ok(firstLine);
    const altered = {
      ...issuedResult.quote,
      line_items: [{
        ...firstLine,
        amount: { ...firstLine.amount, amount_minor: firstLine.amount.amount_minor + 1 },
      }],
      total: { ...issuedResult.quote.total, amount_minor: issuedResult.quote.total.amount_minor + 1 },
    };
    await assert.rejects(repository.putQuote('demo-hotel', altered), /commercial content is immutable/i);

    const accepted = acceptQuote(issuedResult.quote);
    await repository.putQuote('demo-hotel', accepted);
    assert.equal((await repository.getQuote('demo-hotel', accepted.quote_id))?.status, 'accepted');
    await assert.rejects(repository.putQuote('demo-hotel', accepted), /terminal/i);

    const second = await runCoreTransaction(sql, 'demo-hotel', 'create:reject-issued', ({ service }) =>
      service.createDraftQuote({
        merchantId: 'demo-hotel',
        contractId: created.quote.contract_id,
        inputs: { nights: 4 },
        quoteId: 'quote:reject-issued',
        now: Date.parse('2026-08-04T11:06:00.000Z'),
        operationKey: 'create:reject-issued',
      }));
    assert.equal(second.status, 'created');
    const issuedSecond = await runCoreTransaction(sql, 'demo-hotel', 'issue:second', ({ service }) =>
      service.issueQuote({
        merchantId: 'demo-hotel',
        quoteId: 'quote:reject-issued',
        now: Date.parse('2026-08-04T11:07:00.000Z'),
        operationKey: 'issue:second',
      }));
    assert.equal(issuedSecond.quote.status, 'issued');
    const rejected = await runCoreTransaction(sql, 'demo-hotel', 'reject:issued', ({ service }) =>
      service.rejectQuote({
        merchantId: 'demo-hotel',
        quoteId: 'quote:reject-issued',
        now: Date.parse('2026-08-04T11:08:00.000Z'),
        operationKey: 'reject:issued',
      }));
    assert.equal(rejected.quote.status, 'rejected');
  });

  it('fails stale-Contract issuance atomically', async () => {
    const created = await createPersistedQuote('create:stale', 'quote:stale', 7);
    assert.equal(created.status, 'created');
    await publishContract(8, 'publish:stale-v8');
    await assert.rejects(
      runCoreTransaction(sql, 'demo-hotel', 'issue:stale', ({ service }) =>
        service.issueQuote({
          merchantId: 'demo-hotel',
          quoteId: 'quote:stale',
          now: Date.parse('2026-08-04T11:09:00.000Z'),
          operationKey: 'issue:stale',
        })),
      /changed after this Quote was resolved/,
    );
    const repository = new PostgresQuoteRepository(sql, new PostgresContractRepository(sql));
    assert.equal((await repository.getQuote('demo-hotel', 'quote:stale'))?.status, 'needs_merchant_review');
    const events = await new PostgresEventRepository(sql).listEvents('demo-hotel', 'quote:stale');
    assert.equal(events.some((event) => event.type === 'quote_approved'), false);
  });

  it('fails closed on malformed stored Quote and Event JSON', async () => {
    const created = await createPersistedQuote('create:corrupt', 'quote:corrupt');
    assert.equal(created.status, 'created');
    await sql`
      UPDATE opencommerce_quotes
      SET document = jsonb_set(document, '{line_items,0,amount,amount_minor}', '"bad"'::jsonb, false)
      WHERE merchant_id = 'demo-hotel' AND quote_id = 'quote:corrupt'
    `;
    await assert.rejects(
      new PostgresQuoteRepository(sql).getQuote('demo-hotel', 'quote:corrupt'),
      /invalid money|malformed/i,
    );

    let hostilePayload: Record<string, unknown> = { value: true };
    for (let depth = 0; depth < 100; depth += 1) hostilePayload = { nested: hostilePayload };
    await sql`
      INSERT INTO opencommerce_events (
        merchant_id, event_id, type, payload, occurred_at, idempotency_key
      ) VALUES (
        'demo-hotel',
        'event:hostile',
        'intent_received',
        ${sql.json(hostilePayload as never)},
        '2026-08-04T11:11:00.000Z',
        'hostile-event'
      )
    `;
    await assert.rejects(
      new PostgresEventRepository(sql).listEvents('demo-hotel'),
      /structural|depth|invalid/i,
    );
  });

  it('fails closed on hostile nested Quote shapes and violated money invariants', async () => {
    const mutations = [
      ["unknown Money field", "document = jsonb_set(document, '{line_items,0,amount,injected}', 'true'::jsonb, true)"],
      ["unknown line field", "document = jsonb_set(document, '{line_items,0,injected}', 'true'::jsonb, true)"],
      ["duplicate line id", "document = jsonb_set(document, '{line_items}', (document->'line_items') || (document->'line_items'->0), false)"],
      ["malformed nested Money", "document = jsonb_set(document, '{line_items,0,amount}', '{\"currency\":\"USD\"}'::jsonb, false)"],
      ["currency mismatch", "document = jsonb_set(document, '{line_items,0,amount,currency}', '\"EUR\"'::jsonb, false)"],
      ["line sum mismatch", "document = jsonb_set(document, '{line_items,0,amount,amount_minor}', to_jsonb(((document #>> '{line_items,0,amount,amount_minor}')::bigint) + 1), false)"],
    ] as const;
    for (const [label, assignment] of mutations) {
      await sql`TRUNCATE opencommerce_operations, opencommerce_events, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
      await createPersistedQuote(`create:hostile:${label.replaceAll(' ', '-')}`, 'quote:hostile');
      await sql.unsafe(`UPDATE opencommerce_quotes SET ${assignment} WHERE merchant_id = 'demo-hotel' AND quote_id = 'quote:hostile'`);
      await assert.rejects(
        new PostgresQuoteRepository(sql).getQuote('demo-hotel', 'quote:hostile'),
        /malformed|unknown|invalid|differs|duplicate|does not equal/i,
        label,
      );
    }
  });

  it('rolls back a durable receipt with its domain mutation and scopes keys by merchant', async () => {
    const draft = await contract();
    const fingerprint = operationFingerprint({ version: draft.version });
    await assert.rejects(
      runDurableCoreTransaction(
        sql,
        draft.merchant_id,
        'publish:receipt-rollback',
        {
          operationType: 'publish_contract',
          requestFingerprint: fingerprint,
          resultType: 'published_contract',
          resultReference: () => null,
        },
        async ({ contracts }) => {
          await contracts.putDraft(draft.merchant_id, draft);
          await contracts.publish(draft.merchant_id, draft.contract_id);
          throw new Error('injected receipt rollback');
        },
      ),
      /injected receipt rollback/,
    );
    const rolledBack = await sql<{ contracts: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_contracts) AS contracts,
        (SELECT count(*)::integer FROM opencommerce_operations) AS operations
    `;
    assert.deepEqual(rolledBack[0], { contracts: 0, operations: 0 });

    const run = (merchantId: string) => runDurableCoreTransaction(
      sql,
      merchantId,
      'shared-key',
      {
        operationType: 'test',
        requestFingerprint: operationFingerprint({ merchantId }),
        resultType: 'test_result',
        resultReference: (result) => result.merchantId,
      },
      async ({ sql: transaction }) => {
        await transaction`INSERT INTO opencommerce_merchants (merchant_id) VALUES (${merchantId})`;
        return { merchantId };
      },
    );
    assert.deepEqual(await Promise.all([run('merchant-a'), run('merchant-b')]), [
      { merchantId: 'merchant-a' }, { merchantId: 'merchant-b' },
    ]);
    assert.equal((await sql`SELECT * FROM opencommerce_operations`).length, 2);
  });

  it('makes Events append-only and scopes idempotency to the merchant', async () => {
    const repository = new PostgresEventRepository(sql);
    const now = Date.parse('2026-08-04T11:10:00.000Z');
    const eventA = createEvent({
      eventId: 'event:merchant-a',
      merchantId: 'merchant-a',
      type: 'intent_received',
      payload: { intent: 'test' },
      now,
      idempotencyKey: 'same-key',
    });
    const eventB = createEvent({
      eventId: 'event:merchant-b',
      merchantId: 'merchant-b',
      type: 'intent_received',
      payload: { intent: 'test' },
      now,
      idempotencyKey: 'same-key',
    });
    assert.equal((await repository.appendEvent('merchant-a', eventA, 'same-key')).appended, true);
    assert.equal((await repository.appendEvent('merchant-b', eventB, 'same-key')).appended, true);
    await assert.rejects(
      sql`UPDATE opencommerce_events SET payload = '{}'::jsonb WHERE merchant_id = 'merchant-a'`,
      /append-only/i,
    );
    await assert.rejects(
      sql`DELETE FROM opencommerce_events WHERE merchant_id = 'merchant-a'`,
      /append-only/i,
    );
  });
});
