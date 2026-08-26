import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import { POST as publishRoute } from '../../api/opencommerce/core/merchants/[merchantId]/contracts/publish/route';
import { POST as createQuoteRoute } from '../../api/opencommerce/core/merchants/[merchantId]/quotes/route';
import { GET as getQuoteRoute } from '../../api/opencommerce/core/merchants/[merchantId]/quotes/[quoteId]/route';
import { GET as getEventsRoute } from '../../api/opencommerce/core/merchants/[merchantId]/quotes/[quoteId]/events/route';
import { POST as createSessionRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/route';
import { GET as getSessionRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/route';
import { GET as getSessionTraceRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/trace/route';
import { POST as issueMandateRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/route';
import { GET as getMandateRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/route';
import { POST as validateMandateRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/validate/route';
import { POST as revokeMandateRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/revoke/route';
import { POST as executeRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/executions/route';
import { GET as getExecutionRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/executions/[executionAttemptId]/route';
import { POST as reconcileExecutionRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/executions/[executionAttemptId]/reconcile/route';
import { resetMockExecutionAdapter, seedMockExecutionOutcome } from './execution-adapters/mock-adapter';
import type { CommerceContract, FieldProvenance } from '../_lib/types';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import { PostgresContractRepository } from './postgres-repositories';
import { requireTestDatabaseUrl } from './test-database';

const databaseUrl = requireTestDatabaseUrl();
const adminPassword = process.env.OC_CORE_ADMIN_PASSWORD;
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
      disclaimer: 'Synthetic API fixture only',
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
  await sql`TRUNCATE opencommerce_merchant_assets, opencommerce_merchant_profiles, opencommerce_operations, opencommerce_events, opencommerce_executions, opencommerce_mandates, opencommerce_sessions, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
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

  it('creates, reads, traces, replays, and conflicts durable Commerce Sessions', async () => {
    await publish();
    const request = (body: unknown, key = 'create:session:one') => new Request('http://test/api/opencommerce/core/merchants/api-hotel/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(body),
    });
    const [first, replay] = await Promise.all([
      createSessionRoute(request({ intent: 'Book two nights', inputs: { nights: 2, breakfast: null, ignored: 'x' } }), {
        params: Promise.resolve({ merchantId: 'api-hotel' }),
      }),
      createSessionRoute(request({ intent: 'Book two nights', inputs: { ignored: 'x', breakfast: null, nights: 2 } }), {
        params: Promise.resolve({ merchantId: 'api-hotel' }),
      }),
    ]);
    assert.equal(first.status, 200);
    assert.equal(replay.status, 200);
    const firstBody = await first.json() as {
      session: { session_id: string; state: string; quote_id: string; contract_hash: string; input_snapshot: Record<string, unknown> };
      quote_result: { status: string; quote: { quote_id: string; status: string } };
      authorization_grant?: string;
    };
    const replayBody = await replay.json() as typeof firstBody;
    // The durable result replays identically, but the one-time buyer
    // authorization grant is deliberately not part of it: only the call that
    // actually minted the grant carries the secret, and a replay never
    // re-issues it.
    const { authorization_grant: firstGrant, ...firstDurable } = firstBody;
    const { authorization_grant: replayGrant, ...replayDurable } = replayBody;
    assert.deepEqual(replayDurable, firstDurable);
    assert.equal(
      [firstGrant, replayGrant].filter((grant) => grant !== undefined).length,
      1,
      'exactly one of a create and its replay may carry the grant',
    );
    assert.equal(firstBody.session.state, 'open');
    assert.equal(firstBody.quote_result.status, 'created');
    assert.equal(firstBody.quote_result.quote.status, 'needs_merchant_review');
    assert.equal(firstBody.session.quote_id, firstBody.quote_result.quote.quote_id);
    assert.deepEqual(firstBody.session.input_snapshot, { breakfast: null, ignored: 'x', nights: 2 });

    const getSession = await getSessionRoute(new Request('http://test'), {
      params: Promise.resolve({ merchantId: 'api-hotel', sessionId: firstBody.session.session_id }),
    });
    assert.equal(getSession.status, 200);
    assert.deepEqual(await getSession.json(), firstBody.session);

    const trace = await getSessionTraceRoute(new Request('http://test'), {
      params: Promise.resolve({ merchantId: 'api-hotel', sessionId: firstBody.session.session_id }),
    });
    assert.equal(trace.status, 200);
    const traceBody = await trace.json() as { events: Array<{ type: string; session_id: string }> };
    assert.deepEqual(traceBody.events.map((event) => event.type), [
      'intent_received',
      'inputs_updated',
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
    ]);
    assert.equal(traceBody.events.every((event) => event.session_id === firstBody.session.session_id), true);

    const missing = await getSessionRoute(new Request('http://test'), {
      params: Promise.resolve({ merchantId: 'other-merchant', sessionId: firstBody.session.session_id }),
    });
    assert.equal(missing.status, 404);
    const conflict = await createSessionRoute(request({ intent: 'Changed intent', inputs: { nights: 2 } }), {
      params: Promise.resolve({ merchantId: 'api-hotel' }),
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json() as { error: { code: string } }).error.code, 'IDEMPOTENCY_CONFLICT');
    const counts = await sql<{ sessions: number; quotes: number; events: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_sessions WHERE merchant_id = 'api-hotel') AS sessions,
        (SELECT count(*)::integer FROM opencommerce_quotes WHERE merchant_id = 'api-hotel') AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel') AS events,
        (SELECT count(*)::integer FROM opencommerce_operations WHERE merchant_id = 'api-hotel') AS operations
    `;
    assert.deepEqual(counts[0], { sessions: 1, quotes: 1, events: 5, operations: 2 });
  });

  it('rejects malformed Session requests and persists missing-input Sessions without Quotes', async () => {
    await publish();
    const noKey = await createSessionRoute(new Request('http://test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ intent: 'Book', inputs: { nights: 2 } }),
    }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(noKey.status, 400);

    for (const intent of ['', '   ', 42, 'x'.repeat(4097)] as const) {
      const response = await createSessionRoute(new Request('http://test', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': `bad:intent:${typeof intent}:${String(intent).length}` },
        body: JSON.stringify({ intent, inputs: { nights: 2 } }),
      }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
      assert.equal(response.status, 400);
    }

    const fractionalInput = await createSessionRoute(new Request('http://test', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'bad:inputs:fractional' },
      body: JSON.stringify({ intent: 'Book', inputs: { nights: 1.5 } }),
    }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(fractionalInput.status, 400);
    assert.equal(
      (await fractionalInput.json() as { error: { code: string } }).error.code,
      'INVALID_INPUTS',
    );

    const missing = await createSessionRoute(new Request('http://test', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'create:session:missing' },
      body: JSON.stringify({ intent: 'Book but missing details', inputs: {} }),
    }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(missing.status, 200);
    const body = await missing.json() as { session: { state: string; quote_id?: string }; quote_result: { status: string } };
    assert.equal(body.session.state, 'needs_input');
    assert.equal(body.session.quote_id, undefined);
    assert.equal(body.quote_result.status, 'missing_inputs');
    const counts = await sql<{ sessions: number; quotes: number; events: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_sessions WHERE merchant_id = 'api-hotel') AS sessions,
        (SELECT count(*)::integer FROM opencommerce_quotes WHERE merchant_id = 'api-hotel') AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel') AS events
    `;
    assert.deepEqual(counts[0], { sessions: 1, quotes: 0, events: 3 });
  });

  it('conflicts when reusing a Session key after the current Contract binding changes', async () => {
    await publish(21, 'publish:session-binding:v21');
    const request = () => new Request('http://test/api/opencommerce/core/merchants/api-hotel/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'create:session:binding' },
      body: JSON.stringify({ intent: 'Book two nights', inputs: { nights: 2 } }),
    });
    const first = await createSessionRoute(request(), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(first.status, 200);
    const firstBody = await first.json() as { session: { session_id: string; contract_hash: string } };

    const republished = await publish(22, 'publish:session-binding:v22');
    assert.equal(republished.status, 200);
    const conflict = await createSessionRoute(request(), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json() as { error: { code: string } }).error.code, 'IDEMPOTENCY_CONFLICT');
    const counts = await sql<{ sessions: number; quotes: number; events: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_sessions WHERE merchant_id = 'api-hotel') AS sessions,
        (SELECT count(*)::integer FROM opencommerce_quotes WHERE merchant_id = 'api-hotel') AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel') AS events,
        (SELECT count(*)::integer FROM opencommerce_operations WHERE merchant_id = 'api-hotel') AS operations
    `;
    assert.deepEqual(counts[0], { sessions: 1, quotes: 1, events: 5, operations: 3 });
    const stored = await getSessionRoute(new Request('http://test'), {
      params: Promise.resolve({ merchantId: 'api-hotel', sessionId: firstBody.session.session_id }),
    });
    assert.equal(stored.status, 200);
    assert.equal((await stored.json() as { contract_hash: string }).contract_hash, firstBody.session.contract_hash);
  });

  it('persists unresolvable Session outcomes without Quotes', async () => {
    await publish();
    const response = await createSessionRoute(new Request('http://test', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'create:session:unresolvable' },
      body: JSON.stringify({ intent: 'Book too many nights', inputs: { nights: 99 } }),
    }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
    assert.equal(response.status, 200);
    const body = await response.json() as { session: { state: string; quote_id?: string }; quote_result: { status: string } };
    assert.equal(body.session.state, 'unresolvable');
    assert.equal(body.session.quote_id, undefined);
    assert.equal(body.quote_result.status, 'unresolvable');
    const counts = await sql<{ sessions: number; quotes: number; events: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_sessions WHERE merchant_id = 'api-hotel') AS sessions,
        (SELECT count(*)::integer FROM opencommerce_quotes WHERE merchant_id = 'api-hotel') AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel') AS events
    `;
    assert.deepEqual(counts[0], { sessions: 1, quotes: 0, events: 4 });
  });

  it('issues, validates, replays, conflicts, reads, and revokes durable Mandates', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.MERCHANT_PRIVATE_KEY = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    try {
      await publish();
      const sessionResponse = await createSessionRoute(new Request('http://test/api/opencommerce/core/merchants/api-hotel/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'create:session:mandate' },
        body: JSON.stringify({ intent: 'Book two nights', inputs: { nights: 2 } }),
      }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
      assert.equal(sessionResponse.status, 200);
      const sessionBody = await sessionResponse.json() as { session: { session_id: string; quote_id: string } };

      const issueRequest = (ttlSeconds = 300, key = 'issue:mandate:one') => new Request('http://test', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminPassword}`,
          'content-type': 'application/json',
          'idempotency-key': key,
        },
        body: JSON.stringify({ ttl_seconds: ttlSeconds }),
      });
      const first = await issueMandateRoute(issueRequest(), {
        params: Promise.resolve({ merchantId: 'api-hotel', sessionId: sessionBody.session.session_id }),
      });
      const replay = await issueMandateRoute(issueRequest(), {
        params: Promise.resolve({ merchantId: 'api-hotel', sessionId: sessionBody.session.session_id }),
      });
      assert.equal(first.status, 200);
      assert.equal(replay.status, 200);
      const firstBody = await first.json() as { mandate: { body: { mandate_id: string; session_id: string; quote_id: string }; status: string } };
      assert.deepEqual(await replay.json(), firstBody);
      assert.equal(firstBody.mandate.status, 'active');
      assert.equal(firstBody.mandate.body.session_id, sessionBody.session.session_id);
      assert.equal(firstBody.mandate.body.quote_id, sessionBody.session.quote_id);

      const conflict = await issueMandateRoute(issueRequest(301, 'issue:mandate:one'), {
        params: Promise.resolve({ merchantId: 'api-hotel', sessionId: sessionBody.session.session_id }),
      });
      assert.equal(conflict.status, 409);

      const secondActive = await issueMandateRoute(issueRequest(300, 'issue:mandate:two'), {
        params: Promise.resolve({ merchantId: 'api-hotel', sessionId: sessionBody.session.session_id }),
      });
      assert.equal(secondActive.status, 409);

      const getMandate = await getMandateRoute(new Request('http://test'), {
        params: Promise.resolve({
          merchantId: 'api-hotel',
          sessionId: sessionBody.session.session_id,
          mandateId: firstBody.mandate.body.mandate_id,
        }),
      });
      assert.equal(getMandate.status, 200);

      const valid = await validateMandateRoute(new Request('http://test', { method: 'POST' }), {
        params: Promise.resolve({
          merchantId: 'api-hotel',
          sessionId: sessionBody.session.session_id,
          mandateId: firstBody.mandate.body.mandate_id,
        }),
      });
      assert.equal(valid.status, 200);
      assert.equal((await valid.json() as { valid: boolean }).valid, true);

      const revoke = await revokeMandateRoute(new Request('http://test', {
        method: 'POST',
        headers: { authorization: `Bearer ${adminPassword}`, 'idempotency-key': 'revoke:mandate:one' },
      }), {
        params: Promise.resolve({
          merchantId: 'api-hotel',
          sessionId: sessionBody.session.session_id,
          mandateId: firstBody.mandate.body.mandate_id,
        }),
      });
      assert.equal(revoke.status, 200);
      assert.equal((await revoke.json() as { mandate: { status: string } }).mandate.status, 'revoked');

      const secondRevoke = await revokeMandateRoute(new Request('http://test', {
        method: 'POST',
        headers: { authorization: `Bearer ${adminPassword}`, 'idempotency-key': 'revoke:mandate:two' },
      }), {
        params: Promise.resolve({
          merchantId: 'api-hotel',
          sessionId: sessionBody.session.session_id,
          mandateId: firstBody.mandate.body.mandate_id,
        }),
      });
      assert.equal(secondRevoke.status, 409);
      assert.equal((await secondRevoke.json() as { error: { code: string } }).error.code, 'MANDATE_NOT_ACTIVE');

      const counts = await sql<{ mandates: number; mandate_events: number; operations: number }[]>`
        SELECT
          (SELECT count(*)::integer FROM opencommerce_mandates WHERE merchant_id = 'api-hotel') AS mandates,
          (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel' AND mandate_id IS NOT NULL) AS mandate_events,
          (SELECT count(*)::integer FROM opencommerce_operations WHERE merchant_id = 'api-hotel') AS operations
      `;
      assert.deepEqual(counts[0], { mandates: 1, mandate_events: 2, operations: 4 });
    } finally {
      delete process.env.MERCHANT_PRIVATE_KEY;
    }
  });

  describe('durable execution', () => {
    const params = (sessionId: string, mandateId: string, executionAttemptId?: string) =>
      Promise.resolve({
        merchantId: 'api-hotel',
        sessionId,
        mandateId,
        ...(executionAttemptId === undefined ? {} : { executionAttemptId }),
      } as never);

    const executeRequest = (key: string) => new Request('http://test', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminPassword}`,
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify({}),
    });

    /** Publish -> Session -> active Mandate, through the real routes. */
    async function mandated() {
      await publish();
      const sessionResponse = await createSessionRoute(new Request('http://test/api/opencommerce/core/merchants/api-hotel/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'create:session:exec' },
        body: JSON.stringify({ intent: 'Book two nights', inputs: { nights: 2 } }),
      }), { params: Promise.resolve({ merchantId: 'api-hotel' }) });
      assert.equal(sessionResponse.status, 200);
      const sessionBody = await sessionResponse.json() as { session: { session_id: string; quote_id: string } };

      const issued = await issueMandateRoute(new Request('http://test', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminPassword}`,
          'content-type': 'application/json',
          'idempotency-key': 'issue:mandate:exec',
        },
        body: JSON.stringify({ ttl_seconds: 900 }),
      }), { params: Promise.resolve({ merchantId: 'api-hotel', sessionId: sessionBody.session.session_id }) });
      assert.equal(issued.status, 200);
      const mandateBody = await issued.json() as { mandate: { body: { mandate_id: string } } };
      return {
        sessionId: sessionBody.session.session_id,
        quoteId: sessionBody.session.quote_id,
        mandateId: mandateBody.mandate.body.mandate_id,
      };
    }

    async function withSigningKey<T>(callback: () => Promise<T>): Promise<T> {
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      process.env.MERCHANT_PRIVATE_KEY = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
      resetMockExecutionAdapter();
      try {
        return await callback();
      } finally {
        delete process.env.MERCHANT_PRIVATE_KEY;
        delete process.env.OC_MOCK_EXECUTION_OUTCOME;
        resetMockExecutionAdapter();
      }
    }

    it('requires administrator authorization and an Idempotency-Key', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        const unauthorized = await executeRoute(new Request('http://test', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': 'exec:noauth' },
          body: JSON.stringify({}),
        }), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(unauthorized.status, 401);

        const noKey = await executeRoute(new Request('http://test', {
          method: 'POST',
          headers: { authorization: `Bearer ${adminPassword}`, 'content-type': 'application/json' },
          body: JSON.stringify({}),
        }), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(noKey.status, 400);
      });
    });

    it('rejects any caller-supplied execution field', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        const response = await executeRoute(new Request('http://test', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${adminPassword}`,
            'content-type': 'application/json',
            'idempotency-key': 'exec:fields',
          },
          // A caller must not be able to force an outcome or an amount.
          body: JSON.stringify({ outcome: 'succeeded', amount_minor: 1 }),
        }), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(response.status, 400);
        assert.equal((await response.json() as { error: { code: string } }).error.code, 'INVALID_REQUEST');
      });
    });

    it('executes once, consumes the Mandate, and replays without a second adapter call', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        const first = await executeRoute(executeRequest('exec:one'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(first.status, 200);
        const firstBody = await first.json() as {
          execution: { execution_attempt_id: string; state: string; provider_reference: string };
          mandate?: { status: string };
        };
        assert.equal(firstBody.execution.state, 'succeeded');
        assert.equal(firstBody.mandate?.status, 'consumed');
        // The provider idempotency key is the attempt id.
        assert.equal(firstBody.execution.provider_reference, `mock:${firstBody.execution.execution_attempt_id}`);

        const replay = await executeRoute(executeRequest('exec:one'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(replay.status, 200);
        const replayBody = await replay.json() as { execution: { execution_attempt_id: string; state: string } };
        assert.equal(replayBody.execution.execution_attempt_id, firstBody.execution.execution_attempt_id);
        assert.equal(replayBody.execution.state, 'succeeded');

        const counts = await sql<{ executions: number; consumed: number; succeeded: number }[]>`
          SELECT
            (SELECT count(*)::integer FROM opencommerce_executions WHERE merchant_id = 'api-hotel') AS executions,
            (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel' AND type = 'mandate_consumed') AS consumed,
            (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel' AND type = 'execution_succeeded') AS succeeded
        `;
        assert.deepEqual(counts[0], { executions: 1, consumed: 1, succeeded: 1 });
      });
    });

    it('refuses to execute a Mandate that is no longer active', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        const revoke = await revokeMandateRoute(new Request('http://test', {
          method: 'POST',
          headers: { authorization: `Bearer ${adminPassword}`, 'idempotency-key': 'revoke:before:exec' },
        }), { params: Promise.resolve({ merchantId: 'api-hotel', sessionId: ctx.sessionId, mandateId: ctx.mandateId }) });
        assert.equal(revoke.status, 200);

        const response = await executeRoute(executeRequest('exec:revoked'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(response.status, 409);
        assert.equal((await response.json() as { error: { code: string } }).error.code, 'MANDATE_NOT_ACTIVE');
      });
    });

    it('leaves the Mandate active and retryable after a definite failure', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        process.env.OC_MOCK_EXECUTION_OUTCOME = 'failed';
        const failed = await executeRoute(executeRequest('exec:fail'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(failed.status, 200);
        const failedBody = await failed.json() as { execution: { state: string; failure_code: string }; mandate?: unknown };
        assert.equal(failedBody.execution.state, 'failed');
        assert.equal(failedBody.mandate, undefined);
        assert.equal(
          (await sql<{ status: string }[]>`SELECT status FROM opencommerce_mandates WHERE merchant_id = 'api-hotel' AND mandate_id = ${ctx.mandateId}`)[0]?.status,
          'active',
        );

        // A brand new key produces a brand new attempt, which can succeed.
        delete process.env.OC_MOCK_EXECUTION_OUTCOME;
        const retried = await executeRoute(executeRequest('exec:fail:retry'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(retried.status, 200);
        const retriedBody = await retried.json() as { execution: { state: string }; mandate?: { status: string } };
        assert.equal(retriedBody.execution.state, 'succeeded');
        assert.equal(retriedBody.mandate?.status, 'consumed');

        const counts = await sql<{ executions: number; consumed: number }[]>`
          SELECT
            (SELECT count(*)::integer FROM opencommerce_executions WHERE merchant_id = 'api-hotel') AS executions,
            (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel' AND type = 'mandate_consumed') AS consumed
        `;
        assert.deepEqual(counts[0], { executions: 2, consumed: 1 });
      });
    });

    it('blocks a retry while an attempt is in doubt and never consumes on ambiguity', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        process.env.OC_MOCK_EXECUTION_OUTCOME = 'in_doubt';
        const doubted = await executeRoute(executeRequest('exec:doubt'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(doubted.status, 200);
        const doubtedBody = await doubted.json() as { execution: { execution_attempt_id: string; state: string }; mandate?: unknown };
        assert.equal(doubtedBody.execution.state, 'in_doubt');
        assert.equal(doubtedBody.mandate, undefined);
        assert.equal(
          (await sql<{ status: string }[]>`SELECT status FROM opencommerce_mandates WHERE merchant_id = 'api-hotel' AND mandate_id = ${ctx.mandateId}`)[0]?.status,
          'active',
        );

        delete process.env.OC_MOCK_EXECUTION_OUTCOME;
        const blocked = await executeRoute(executeRequest('exec:doubt:retry'), { params: params(ctx.sessionId, ctx.mandateId) });
        assert.equal(blocked.status, 409);
        assert.equal((await blocked.json() as { error: { code: string } }).error.code, 'EXECUTION_OPEN_CONFLICT');

        // Still exactly one attempt: the blocked retry created nothing.
        const counts = await sql<{ executions: number }[]>`
          SELECT (SELECT count(*)::integer FROM opencommerce_executions WHERE merchant_id = 'api-hotel') AS executions
        `;
        assert.equal(counts[0]?.executions, 1);
      });
    });

    it('reconciles an in_doubt attempt to succeeded and consumes exactly once', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        process.env.OC_MOCK_EXECUTION_OUTCOME = 'in_doubt';
        const doubted = await executeRoute(executeRequest('exec:reconcile'), { params: params(ctx.sessionId, ctx.mandateId) });
        const attemptId = (await doubted.json() as { execution: { execution_attempt_id: string } }).execution.execution_attempt_id;
        delete process.env.OC_MOCK_EXECUTION_OUTCOME;

        // The provider now confirms the effect against the same idempotency key.
        seedMockExecutionOutcome(attemptId, { status: 'succeeded', provider_reference: `mock:${attemptId}` });

        const reconciled = await reconcileExecutionRoute(new Request('http://test', {
          method: 'POST',
          headers: { authorization: `Bearer ${adminPassword}`, 'idempotency-key': 'reconcile:one' },
        }), { params: params(ctx.sessionId, ctx.mandateId, attemptId) });
        assert.equal(reconciled.status, 200);
        const body = await reconciled.json() as {
          execution: { state: string; reconcile_count: number };
          mandate?: { status: string };
        };
        assert.equal(body.execution.state, 'succeeded');
        assert.equal(body.execution.reconcile_count, 1);
        assert.equal(body.mandate?.status, 'consumed');

        const counts = await sql<{ executions: number; consumed: number; recovered: number }[]>`
          SELECT
            (SELECT count(*)::integer FROM opencommerce_executions WHERE merchant_id = 'api-hotel') AS executions,
            (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel' AND type = 'mandate_consumed') AS consumed,
            (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'api-hotel' AND type = 'execution_recovered') AS recovered
        `;
        assert.deepEqual(counts[0], { executions: 1, consumed: 1, recovered: 1 });
      });
    });

    it('keeps an attempt in doubt when the provider still cannot confirm', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        process.env.OC_MOCK_EXECUTION_OUTCOME = 'in_doubt';
        const doubted = await executeRoute(executeRequest('exec:unresolved'), { params: params(ctx.sessionId, ctx.mandateId) });
        const attemptId = (await doubted.json() as { execution: { execution_attempt_id: string } }).execution.execution_attempt_id;
        delete process.env.OC_MOCK_EXECUTION_OUTCOME;

        // Nothing seeded: the mock honestly reports it still cannot confirm.
        const reconciled = await reconcileExecutionRoute(new Request('http://test', {
          method: 'POST',
          headers: { authorization: `Bearer ${adminPassword}`, 'idempotency-key': 'reconcile:unresolved' },
        }), { params: params(ctx.sessionId, ctx.mandateId, attemptId) });
        assert.equal(reconciled.status, 200);
        const body = await reconciled.json() as { execution: { state: string; reconcile_count: number }; mandate?: unknown };
        assert.equal(body.execution.state, 'in_doubt');
        assert.equal(body.execution.reconcile_count, 1);
        assert.equal(body.mandate, undefined);
        assert.equal(
          (await sql<{ status: string }[]>`SELECT status FROM opencommerce_mandates WHERE merchant_id = 'api-hotel' AND mandate_id = ${ctx.mandateId}`)[0]?.status,
          'active',
        );
      });
    });

    it('refuses to reconcile an attempt that is not in doubt', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        const done = await executeRoute(executeRequest('exec:notdoubt'), { params: params(ctx.sessionId, ctx.mandateId) });
        const attemptId = (await done.json() as { execution: { execution_attempt_id: string } }).execution.execution_attempt_id;

        // Already terminal: the durable answer is returned, not a re-query.
        const reconciled = await reconcileExecutionRoute(new Request('http://test', {
          method: 'POST',
          headers: { authorization: `Bearer ${adminPassword}`, 'idempotency-key': 'reconcile:notdoubt' },
        }), { params: params(ctx.sessionId, ctx.mandateId, attemptId) });
        assert.equal(reconciled.status, 200);
        assert.equal((await reconciled.json() as { execution: { state: string } }).execution.state, 'succeeded');

        const unauthorized = await reconcileExecutionRoute(new Request('http://test', {
          method: 'POST',
          headers: { 'idempotency-key': 'reconcile:noauth' },
        }), { params: params(ctx.sessionId, ctx.mandateId, attemptId) });
        assert.equal(unauthorized.status, 401);
      });
    });

    it('scopes execution reads to the merchant, Session and Mandate', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        const done = await executeRoute(executeRequest('exec:read'), { params: params(ctx.sessionId, ctx.mandateId) });
        const attemptId = (await done.json() as { execution: { execution_attempt_id: string } }).execution.execution_attempt_id;

        const found = await getExecutionRoute(new Request('http://test'), {
          params: params(ctx.sessionId, ctx.mandateId, attemptId),
        });
        assert.equal(found.status, 200);
        assert.equal((await found.json() as { execution_attempt_id: string }).execution_attempt_id, attemptId);

        for (const scoped of [
          getExecutionRoute(new Request('http://test'), {
            params: Promise.resolve({ merchantId: 'other-merchant', sessionId: ctx.sessionId, mandateId: ctx.mandateId, executionAttemptId: attemptId }),
          }),
          getExecutionRoute(new Request('http://test'), {
            params: params('session:other', ctx.mandateId, attemptId),
          }),
          getExecutionRoute(new Request('http://test'), {
            params: params(ctx.sessionId, 'mandate:other', attemptId),
          }),
          getExecutionRoute(new Request('http://test'), {
            params: params(ctx.sessionId, ctx.mandateId, 'exec:missing'),
          }),
        ]) {
          assert.equal((await scoped).status, 404);
        }
      });
    });

    it('projects the whole intent-to-execution trace onto the Session timeline', async () => {
      await withSigningKey(async () => {
        const ctx = await mandated();
        await executeRoute(executeRequest('exec:trace'), { params: params(ctx.sessionId, ctx.mandateId) });

        const trace = await getSessionTraceRoute(new Request('http://test'), {
          params: Promise.resolve({ merchantId: 'api-hotel', sessionId: ctx.sessionId }),
        });
        assert.equal(trace.status, 200);
        const body = await trace.json() as { events: { type: string; mandate_id?: string; quote_id?: string }[] };
        assert.deepEqual(body.events.map((event) => event.type), [
          'intent_received',
          'inputs_updated',
          'resolution_started',
          'quote_created',
          'merchant_review_requested',
          'quote_approved',
          'mandate_issued',
          'execution_requested',
          'mandate_consumed',
          'execution_succeeded',
        ]);
        for (const event of body.events.filter((item) => item.type.startsWith('execution_'))) {
          assert.equal(event.mandate_id, ctx.mandateId);
          assert.equal(event.quote_id, ctx.quoteId);
        }
      });
    });
  });
});
