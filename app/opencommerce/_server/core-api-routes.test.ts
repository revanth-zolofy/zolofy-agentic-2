import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { POST as publishRoute } from '../../api/opencommerce/core/merchants/[merchantId]/contracts/publish/route';
import { POST as createQuoteRoute } from '../../api/opencommerce/core/merchants/[merchantId]/quotes/route';
import { GET as getQuoteRoute } from '../../api/opencommerce/core/merchants/[merchantId]/quotes/[quoteId]/route';
import { GET as getEventsRoute } from '../../api/opencommerce/core/merchants/[merchantId]/quotes/[quoteId]/events/route';
import type { CommerceContract, FieldProvenance } from '../_lib/types';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import { PostgresContractRepository } from './postgres-repositories';

const databaseUrl = process.env.OPENCOMMERCE_TEST_DATABASE_URL;
const adminPassword = process.env.OC_CORE_ADMIN_PASSWORD;
if (!databaseUrl) throw new Error('OPENCOMMERCE_TEST_DATABASE_URL is required');
if (!adminPassword) throw new Error('OC_CORE_ADMIN_PASSWORD is required');
const sql = createOpenCommerceDatabase(databaseUrl, { max: 6 });

const provenance = (reviewStatus: FieldProvenance['reviewStatus']): FieldProvenance => ({
  sourceUrl: 'https://example.test/rates',
  sourceTitle: 'Rates',
  sourceExcerpt: 'Room from USD 145.25 per night',
  confidence: 'medium',
  reviewStatus,
  provider: 'firecrawl',
  extractedAt: '2026-08-04T09:00:00.000Z',
});

function legacyContract(version = 21): CommerceContract {
  return {
    merchantSlug: 'api-hotel',
    channel: 'published',
    version,
    updatedAt: `2026-08-04T10:${version}:00.000Z`,
    publishedAt: `2026-08-04T10:${version}:00.000Z`,
    merchant: {
      slug: 'api-hotel',
      name: 'API Hotel',
      currency: 'USD',
      source: 'website_import',
      createdAt: '2026-08-04T08:00:00.000Z',
      namespaces: { sessions: 'ses_api', traces: 'trc_api' },
      offeringTypes: [{
        key: 'rooms', label: 'Rooms', labelSingular: 'Room',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'base_rate', label: 'Base rate', type: 'money', required: true },
        ],
        listColumns: ['name', 'base_rate'],
      }],
      flows: [{
        key: 'stay', label: 'Stay', description: 'Resolve a room.', samplePrompts: ['Two nights'],
        variables: [
          { key: 'nights', label: 'Nights', type: 'number', required: true, min: 1, max: 30, question: 'How many nights?' },
          { key: 'breakfast', label: 'Breakfast', type: 'boolean', required: false, default: false, question: 'Add breakfast?' },
        ],
        slots: [{
          key: 'room', label: 'Room', offeringType: 'rooms', required: true,
          prefer: [{ field: 'base_rate', direction: 'asc' }],
          price: { field: 'base_rate', multiplyBy: ['nights'], unitNote: '/ night' },
        }],
        handoff: { label: 'Request booking', note: 'Synthetic only' },
      }],
      provenance: { currency: provenance('confirmed') },
    },
    offerings: [{
      id: 'room_standard', type: 'rooms', status: 'active',
      values: { name: 'Standard room', base_rate: 145.25 },
      provenance: { name: provenance('confirmed'), base_rate: provenance('confirmed') },
    }],
  };
}

function review(version = 21) {
  return {
    merchant_id: 'api-hotel',
    legacy_version: version,
    flow_key: 'stay',
    currency: 'confirmed',
    generated_projection: 'confirmed',
    reviewed_at: '2026-08-04T10:30:00.000Z',
  } as const;
}

function publishRequest(body: unknown, operationKey = 'publish:api') {
  return new Request('http://test/api/opencommerce/core/merchants/api-hotel/contracts/publish', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${adminPassword}`,
      'content-type': 'application/json',
      'idempotency-key': operationKey,
    },
    body: JSON.stringify(body),
  });
}

async function publish(version = 21, operationKey = `publish:api:${version}`) {
  return publishRoute(
    publishRequest({ legacyContract: legacyContract(version), flowKey: 'stay', review: review(version) }, operationKey),
    { params: Promise.resolve({ merchantId: 'api-hotel' }) },
  );
}

before(async () => {
  await applyOpenCommerceMigrations(sql);
});

beforeEach(async () => {
  await sql`TRUNCATE opencommerce_operations, opencommerce_events, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
});

after(async () => {
  await sql.end({ timeout: 5 });
});

describe('PR5 Core route boundary', () => {
  it('requires server administrator authorization for publication', async () => {
    const request = publishRequest({ legacyContract: legacyContract(), flowKey: 'stay', review: review() });
    request.headers.delete('authorization');
    const response = await publishRoute(request, { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(response.status, 401);
  });

  it('rejects route/body merchant mismatch', async () => {
    const response = await publishRoute(
      publishRequest({ legacyContract: legacyContract(), flowKey: 'stay', review: review() }),
      { params: Promise.resolve({ merchantId: 'another-merchant' }) },
    );
    assert.equal(response.status, 400);
  });

  it('rejects missing explicit publication review authority', async () => {
    const response = await publishRoute(
      publishRequest({ legacyContract: legacyContract(), flowKey: 'stay', review: { ...review(), generated_projection: 'extracted' } }),
      { params: Promise.resolve({ merchantId: 'api-hotel' }) },
    );
    assert.equal(response.status, 422);
  });

  it('adapts, authorizes, hashes and publishes the legacy Contract server-side', async () => {
    const response = await publish();
    assert.equal(response.status, 200);
    const body = await response.json() as { contract: { status: string; contract_hash: string; version: number } };
    assert.equal(body.contract.status, 'published');
    assert.equal(body.contract.version, 21);
    assert.match(body.contract.contract_hash, /^sha256:[0-9a-f]{64}$/);
    const stored = await new PostgresContractRepository(sql).getPublishedContract('api-hotel');
    assert.equal(stored?.metadata?.legacy_flow_key, 'stay');
    assert.equal(stored?.status, 'published');
  });

  it('requires Idempotency-Key for public Quote creation', async () => {
    await publish();
    const response = await createQuoteRoute(
      new Request('http://test/api/opencommerce/core/merchants/api-hotel/quotes', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inputs: { nights: 2 } }),
      }),
      { params: Promise.resolve({ merchantId: 'api-hotel' }) },
    );
    assert.equal(response.status, 400);
  });

  it('replays publication durably and conflicts without creating another version', async () => {
    const [first, replay] = await Promise.all([
      publish(21, 'publish:durable-replay'),
      publish(21, 'publish:durable-replay'),
    ]);
    assert.equal(first.status, 200);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), await first.json());

    const conflict = await publish(22, 'publish:durable-replay');
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json() as { error: { code: string } }).error.code, 'IDEMPOTENCY_CONFLICT');
    const counts = await sql<{ contracts: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_contracts WHERE merchant_id = 'api-hotel') AS contracts,
        (SELECT count(*)::integer FROM opencommerce_operations WHERE merchant_id = 'api-hotel') AS operations
    `;
    assert.deepEqual(counts[0], { contracts: 1, operations: 1 });
  });

  it('creates one review-only Quote and ordered Events from the server publication', async () => {
    await publish();
    const request = (inputs: Record<string, unknown> = { nights: 2 }) => new Request('http://test/api/opencommerce/core/merchants/api-hotel/quotes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'create:api:one' },
      body: JSON.stringify({ inputs }),
    });
    const [first, replay] = await Promise.all([
      createQuoteRoute(request({ ignored: 'x', nights: 2, breakfast: null }), { params: Promise.resolve({ merchantId: 'api-hotel' }) }),
      createQuoteRoute(request({ nights: 2, breakfast: false }), { params: Promise.resolve({ merchantId: 'api-hotel' }) }),
    ]);
    assert.equal(first.status, 200);
    assert.equal(replay.status, 200);
    const firstBody = await first.json() as { status: string; quote: { quote_id: string; status: string; contract_hash: string; esku?: unknown } };
    const replayBody = await replay.json() as typeof firstBody;
    assert.equal(firstBody.status, 'created');
    assert.equal(firstBody.quote.status, 'needs_merchant_review');
    assert.equal(firstBody.quote.quote_id, replayBody.quote.quote_id);
    assert.equal(firstBody.quote.esku, undefined);

    const quoteResponse = await getQuoteRoute(new Request('http://test'), {
      params: Promise.resolve({ merchantId: 'api-hotel', quoteId: firstBody.quote.quote_id }),
    });
    assert.equal(quoteResponse.status, 200);
    const eventsResponse = await getEventsRoute(new Request('http://test'), {
      params: Promise.resolve({ merchantId: 'api-hotel', quoteId: firstBody.quote.quote_id }),
    });
    assert.equal(eventsResponse.status, 200);
    const events = await eventsResponse.json() as Array<{ type: string }>;
    assert.deepEqual(events.map((event) => event.type), [
      'quote_created', 'merchant_review_requested',
    ]);
    const conflictRequest = new Request('http://test/api/opencommerce/core/merchants/api-hotel/quotes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'create:api:one' },
      body: JSON.stringify({ inputs: { nights: 3 } }),
    });
    const conflict = await createQuoteRoute(conflictRequest, {
      params: Promise.resolve({ merchantId: 'api-hotel' }),
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json() as { error: { code: string } }).error.code, 'IDEMPOTENCY_CONFLICT');
    const counts = await sql<{ quotes: number; events: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_quotes WHERE merchant_id = 'api-hotel') AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel') AS events,
        (SELECT count(*)::integer FROM opencommerce_operations WHERE merchant_id = 'api-hotel') AS operations
    `;
    assert.deepEqual(counts[0], { quotes: 1, events: 3, operations: 2 });
  });
});
