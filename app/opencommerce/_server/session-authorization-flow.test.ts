/**
 * Durable buyer-authorization path, exercised through the real HTTP route
 * handlers against a real PostgreSQL database.
 *
 * NOTE ON THE MERCHANT APPROVAL STEP: there is no merchant quote-approval
 * route yet, so these tests move a Quote to `issued` through the application
 * service directly. That is a gap in the product surface, not in the tests —
 * the buyer path is unreachable end-to-end through HTTP until that route
 * exists.
 */

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import { POST as publishRoute } from '../../api/opencommerce/core/merchants/[merchantId]/contracts/publish/route';
import { POST as createSessionRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/route';
import { GET as getSessionTraceRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/trace/route';
import { POST as authorizeRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/authorize/route';
import { POST as issueMandateRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/route';
import { POST as validateMandateRoute } from '../../api/opencommerce/core/merchants/[merchantId]/sessions/[sessionId]/mandates/[mandateId]/validate/route';
import type { CommerceContract, FieldProvenance } from '../_lib/types';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import { runCoreTransaction } from './unit-of-work';

const databaseUrl = process.env.OPENCOMMERCE_TEST_DATABASE_URL;
const adminPassword = process.env.OC_CORE_ADMIN_PASSWORD;
if (!databaseUrl) throw new Error('OPENCOMMERCE_TEST_DATABASE_URL is required');
if (!adminPassword) throw new Error('OC_CORE_ADMIN_PASSWORD is required');
const sql = createOpenCommerceDatabase(databaseUrl, { max: 8 });

const MERCHANT = 'auth-hotel';

const provenance = (reviewStatus: FieldProvenance['reviewStatus']): FieldProvenance => ({
  sourceUrl: 'https://example.test/rates',
  sourceTitle: 'Rates',
  confidence: 'medium',
  reviewStatus,
  provider: 'firecrawl',
  extractedAt: '2026-08-04T09:00:00.000Z',
});

function legacyContract(version = 31, baseRate = 145.25): CommerceContract {
  return {
    merchantSlug: MERCHANT,
    channel: 'published',
    version,
    updatedAt: `2026-08-04T10:${version}:00.000Z`,
    publishedAt: `2026-08-04T10:${version}:00.000Z`,
    merchant: {
      slug: MERCHANT,
      name: 'Authorization Hotel',
      currency: 'USD',
      disclaimer: 'Synthetic authorization fixture only',
      source: 'website_import',
      createdAt: '2026-08-04T08:00:00.000Z',
      namespaces: { sessions: 'ses_auth', traces: 'trc_auth' },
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
      values: { name: 'Standard room', base_rate: baseRate },
      provenance: { name: provenance('confirmed'), base_rate: provenance('confirmed') },
    }],
  };
}

function review(version = 31) {
  return {
    merchant_id: MERCHANT,
    legacy_version: version,
    flow_key: 'stay',
    currency: 'confirmed',
    generated_projection: 'confirmed',
    reviewed_at: '2026-08-04T10:30:00.000Z',
  } as const;
}

async function publish(version = 31, baseRate = 145.25) {
  const response = await publishRoute(
    new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/contracts/publish`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminPassword}`,
        'content-type': 'application/json',
        'idempotency-key': `publish:auth:${version}`,
      },
      body: JSON.stringify({
        legacyContract: legacyContract(version, baseRate),
        flowKey: 'stay',
        review: review(version),
      }),
    }),
    { params: Promise.resolve({ merchantId: MERCHANT }) },
  );
  assert.equal(response.status, 200);
  return response;
}

type SessionBody = {
  readonly session: { readonly session_id: string; readonly quote_id?: string; readonly state: string };
  readonly quote_result: { readonly status: string; readonly quote?: { readonly quote_id: string } };
  readonly authorization?: { readonly quote_id: string; readonly expires_at: string };
  readonly authorization_grant?: string;
};

async function createSession(operationKey = 'session:auth:1', nights = 2): Promise<SessionBody> {
  const response = await createSessionRoute(
    new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': operationKey },
      body: JSON.stringify({ intent: 'Book a stay', inputs: { nights } }),
    }),
    { params: Promise.resolve({ merchantId: MERCHANT }) },
  );
  assert.equal(response.status, 200);
  return await response.json() as SessionBody;
}

/**
 * Merchant approval. Performed through the service because no HTTP route
 * exposes it yet.
 */
async function approveQuote(quoteId: string, sessionId: string) {
  return runCoreTransaction(sql, MERCHANT, `approve:${quoteId}`, async ({ service }) =>
    service.issueQuote({
      merchantId: MERCHANT,
      quoteId,
      sessionId,
      operationKey: `approve:${quoteId}`,
      now: Date.now(),
    }));
}

function authorizeRequest(
  sessionId: string,
  grant: string | null,
  body: unknown,
  operationKey = `authorize:${sessionId}`,
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'idempotency-key': operationKey,
  };
  if (grant !== null) headers.authorization = `Grant ${grant}`;
  return new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/sessions/${sessionId}/authorize`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

async function authorize(
  sessionId: string,
  grant: string | null,
  quoteId: string | undefined,
  operationKey?: string,
) {
  return authorizeRoute(
    authorizeRequest(sessionId, grant, quoteId === undefined ? {} : { quote_id: quoteId }, operationKey),
    { params: Promise.resolve({ merchantId: MERCHANT, sessionId }) },
  );
}

async function errorCode(response: Response): Promise<string> {
  return (await response.json() as { error: { code: string } }).error.code;
}

type AuthorizationRow = {
  readonly authorization_grant_digest: string | null;
  readonly authorization_grant_expires_at: Date | null;
  readonly authorization_quote_id: string | null;
  readonly authorized_at: Date | null;
  readonly authorized_mandate_id: string | null;
};

async function authorizationRow(sessionId: string): Promise<AuthorizationRow> {
  const rows = await sql<AuthorizationRow[]>`
    SELECT authorization_grant_digest, authorization_grant_expires_at,
           authorization_quote_id, authorized_at, authorized_mandate_id
    FROM opencommerce_sessions
    WHERE merchant_id = ${MERCHANT} AND session_id = ${sessionId}
  `;
  assert.ok(rows[0] !== undefined, 'session row should exist');
  return rows[0];
}

/** An open Session whose Quote the merchant has already approved. */
async function authorizableSession(operationKey = 'session:auth:ready') {
  await publish();
  const session = await createSession(operationKey);
  const quoteId = session.session.quote_id;
  assert.ok(quoteId !== undefined, 'session should resolve to a Quote');
  assert.ok(session.authorization_grant !== undefined, 'session should mint a grant');
  await approveQuote(quoteId, session.session.session_id);
  return { session, quoteId, grant: session.authorization_grant };
}

before(async () => {
  await applyOpenCommerceMigrations(sql);
  // Core Mandates are RS256-signed. A throwaway key pair is generated for this
  // process only; no key material is read from or written to the environment.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.MERCHANT_PRIVATE_KEY = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
});

beforeEach(async () => {
  await sql`TRUNCATE opencommerce_operations, opencommerce_events, opencommerce_executions, opencommerce_mandates, opencommerce_sessions, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
});

after(async () => {
  delete process.env.MERCHANT_PRIVATE_KEY;
  await sql.end({ timeout: 5 });
});

describe('buyer authorization grant issuance', () => {
  it('mints a grant bound to the resolved Quote and stores only its digest', async () => {
    await publish();
    const session = await createSession();
    const quoteId = session.session.quote_id;

    assert.equal(session.session.state, 'open');
    assert.ok(quoteId !== undefined);
    assert.match(session.authorization_grant ?? '', /^grant_[A-Za-z0-9_-]{43}$/);
    assert.equal(session.authorization?.quote_id, quoteId);

    const row = await authorizationRow(session.session.session_id);
    assert.match(row.authorization_grant_digest ?? '', /^sha256:[0-9a-f]{64}$/);
    assert.equal(row.authorization_quote_id, quoteId);
    assert.equal(row.authorized_at, null);
    assert.ok(row.authorization_grant_expires_at !== null);
  });

  it('never persists the raw grant anywhere', async () => {
    await publish();
    const session = await createSession();
    const grant = session.authorization_grant ?? '';
    assert.notEqual(grant, '');

    const sessions = await sql<{ hit: number }[]>`
      SELECT count(*)::integer AS hit FROM opencommerce_sessions
      WHERE authorization_grant_digest = ${grant} OR document::text LIKE ${`%${grant}%`}
    `;
    const operations = await sql<{ hit: number }[]>`
      SELECT count(*)::integer AS hit FROM opencommerce_operations
      WHERE result_document::text LIKE ${`%${grant}%`} OR request_fingerprint LIKE ${`%${grant}%`}
    `;
    assert.equal(sessions[0]?.hit, 0);
    assert.equal(operations[0]?.hit, 0);
  });

  it('does not re-issue a grant when a Session creation is replayed', async () => {
    await publish();
    const first = await createSession('session:replay');
    const replay = await createSession('session:replay');

    assert.ok(first.authorization_grant !== undefined);
    assert.equal(replay.authorization_grant, undefined);
    assert.equal(replay.session.session_id, first.session.session_id);
    assert.equal(replay.authorization?.quote_id, first.authorization?.quote_id);
  });
});

describe('buyer authorization redemption', () => {
  it('accepts the Quote and issues a Mandate bound to the same Quote, contract and total', async () => {
    const { session, quoteId, grant } = await authorizableSession();

    const response = await authorize(session.session.session_id, grant, quoteId);
    assert.equal(response.status, 200);
    const body = await response.json() as {
      readonly quote: { readonly status: string; readonly total: { amount_minor: number; currency: string }; readonly currency: string; readonly contract_hash: string; readonly contract_version: number };
      readonly mandate: { readonly status: string; readonly body: Record<string, unknown> };
      readonly events: readonly { readonly type: string }[];
    };

    assert.equal(body.quote.status, 'accepted');
    assert.equal(body.mandate.status, 'active');

    // The Mandate must bind the exact same commercial facts as the Quote.
    assert.equal(body.mandate.body.quote_id, quoteId);
    assert.equal(body.mandate.body.session_id, session.session.session_id);
    assert.equal(body.mandate.body.merchant_id, MERCHANT);
    assert.equal(body.mandate.body.contract_hash, body.quote.contract_hash);
    assert.equal(body.mandate.body.contract_version, body.quote.contract_version);
    assert.deepEqual(body.mandate.body.total, body.quote.total);
    assert.equal((body.mandate.body.total as { currency: string }).currency, body.quote.currency);

    // 2 nights at 145.25 USD, in exact minor units, computed by the merchant's
    // own deterministic logic and never by this path.
    assert.deepEqual(body.quote.total, { amount_minor: 29_050, currency: 'USD' });

    assert.deepEqual(body.events.map((event) => event.type), ['quote_accepted', 'mandate_issued']);

    const row = await authorizationRow(session.session.session_id);
    assert.equal(row.authorization_grant_digest, null, 'grant must be spent');
    assert.ok(row.authorized_at !== null);
    assert.equal(row.authorized_mandate_id, body.mandate.body.mandate_id);
  });

  it('produces a Mandate the validate route accepts', async () => {
    const { session, quoteId, grant } = await authorizableSession();
    const authorized = await authorize(session.session.session_id, grant, quoteId);
    const mandateId = ((await authorized.json()) as { mandate: { body: { mandate_id: string } } }).mandate.body.mandate_id;

    const response = await validateMandateRoute(
      new Request('http://test/validate', { method: 'POST' }),
      { params: Promise.resolve({ merchantId: MERCHANT, sessionId: session.session.session_id, mandateId }) },
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { valid: boolean }).valid, true);
  });

  it('records a complete ordered trace', async () => {
    const { session, quoteId, grant } = await authorizableSession();
    await authorize(session.session.session_id, grant, quoteId);

    const response = await getSessionTraceRoute(
      new Request('http://test/trace'),
      { params: Promise.resolve({ merchantId: MERCHANT, sessionId: session.session.session_id }) },
    );
    assert.equal(response.status, 200);
    const trace = await response.json() as { events: readonly { type: string; session_id?: string }[] };

    assert.deepEqual(trace.events.map((event) => event.type), [
      'intent_received',
      'inputs_updated',
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
      'quote_approved',
      'quote_accepted',
      'mandate_issued',
    ]);
    for (const event of trace.events) {
      assert.equal(event.session_id, session.session.session_id);
    }
  });

  it('refuses a grant that does not match the stored digest', async () => {
    const { session, quoteId } = await authorizableSession();
    const other = await createSession('session:auth:other');

    const response = await authorize(session.session.session_id, other.authorization_grant ?? null, quoteId);
    assert.equal(response.status, 401);
    assert.equal(await errorCode(response), 'AUTHORIZATION_GRANT_INVALID');

    const row = await authorizationRow(session.session.session_id);
    assert.ok(row.authorization_grant_digest !== null, 'a failed attempt must not spend the grant');
  });

  it('refuses a malformed or absent grant at the boundary', async () => {
    const { session, quoteId } = await authorizableSession();

    const missing = await authorize(session.session.session_id, null, quoteId);
    assert.equal(missing.status, 401);
    assert.equal(await errorCode(missing), 'AUTHORIZATION_GRANT_REQUIRED');

    const malformed = await authorize(session.session.session_id, 'grant_short', quoteId, 'authorize:malformed');
    assert.equal(malformed.status, 401);
    assert.equal(await errorCode(malformed), 'AUTHORIZATION_GRANT_REQUIRED');
  });

  it('refuses an expired grant', async () => {
    const { session, quoteId, grant } = await authorizableSession();

    // Simulating the passage of time. The authorization guard trigger makes
    // grant expiry immutable on purpose, so it is disabled for exactly this
    // write and restored immediately.
    await sql`ALTER TABLE opencommerce_sessions DISABLE TRIGGER opencommerce_sessions_guard_authorization`;
    await sql`
      UPDATE opencommerce_sessions
      SET authorization_grant_expires_at = now() - interval '1 second'
      WHERE merchant_id = ${MERCHANT} AND session_id = ${session.session.session_id}
    `;
    await sql`ALTER TABLE opencommerce_sessions ENABLE TRIGGER opencommerce_sessions_guard_authorization`;

    const response = await authorize(session.session.session_id, grant, quoteId);
    assert.equal(response.status, 401);
    assert.equal(await errorCode(response), 'AUTHORIZATION_GRANT_EXPIRED');

    const row = await authorizationRow(session.session.session_id);
    assert.ok(row.authorization_grant_digest !== null, 'an expired attempt must not spend the grant');
  });

  it('refuses a second redemption of the same grant', async () => {
    const { session, quoteId, grant } = await authorizableSession();

    const first = await authorize(session.session.session_id, grant, quoteId, 'authorize:once');
    assert.equal(first.status, 200);

    const second = await authorize(session.session.session_id, grant, quoteId, 'authorize:twice');
    assert.equal(second.status, 409);
    assert.equal(await errorCode(second), 'AUTHORIZATION_ALREADY_USED');

    const mandates = await sql<{ count: number }[]>`
      SELECT count(*)::integer AS count FROM opencommerce_mandates WHERE merchant_id = ${MERCHANT}
    `;
    assert.equal(mandates[0]?.count, 1);
  });

  it('refuses authorization for a Quote the grant is not bound to', async () => {
    const { session, grant } = await authorizableSession();

    const response = await authorize(session.session.session_id, grant, 'quote:someone-elses');
    assert.equal(response.status, 409);
    assert.equal(await errorCode(response), 'AUTHORIZATION_QUOTE_MISMATCH');

    const row = await authorizationRow(session.session.session_id);
    assert.ok(row.authorization_grant_digest !== null);
  });

  it('requires the Quote to be named explicitly', async () => {
    const { session, grant } = await authorizableSession();

    const response = await authorize(session.session.session_id, grant, undefined);
    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), 'INVALID_REQUEST');
  });

  it('refuses authorization once the Contract has moved underneath the Quote', async () => {
    const { session, quoteId, grant } = await authorizableSession();

    // The merchant republishes at a different rate: the authorized Quote is
    // now stale and must not be redeemable.
    await publish(32, 168.5);

    const response = await authorize(session.session.session_id, grant, quoteId);
    assert.equal(response.status, 409);
    assert.equal(await errorCode(response), 'CONTRACT_CHANGED');

    const row = await authorizationRow(session.session.session_id);
    assert.equal(row.authorized_at, null);
    assert.ok(row.authorization_grant_digest !== null, 'a rolled-back attempt must not spend the grant');
    const mandates = await sql<{ count: number }[]>`
      SELECT count(*)::integer AS count FROM opencommerce_mandates WHERE merchant_id = ${MERCHANT}
    `;
    assert.equal(mandates[0]?.count, 0);
  });

  it('never approves a Quote that still requires merchant review', async () => {
    await publish();
    const session = await createSession();
    const quoteId = session.session.quote_id;
    assert.ok(quoteId !== undefined);

    // Deliberately NOT approved by the merchant.
    const response = await authorize(session.session.session_id, session.authorization_grant ?? null, quoteId);
    assert.equal(response.status, 409);
    assert.equal(await errorCode(response), 'MERCHANT_APPROVAL_REQUIRED');

    const quotes = await sql<{ status: string }[]>`
      SELECT status FROM opencommerce_quotes WHERE merchant_id = ${MERCHANT} AND quote_id = ${quoteId}
    `;
    assert.equal(quotes[0]?.status, 'needs_merchant_review', 'buyer authorization must never grant merchant authority');

    const mandates = await sql<{ count: number }[]>`
      SELECT count(*)::integer AS count FROM opencommerce_mandates WHERE merchant_id = ${MERCHANT}
    `;
    assert.equal(mandates[0]?.count, 0);

    const row = await authorizationRow(session.session.session_id);
    assert.ok(row.authorization_grant_digest !== null, 'the grant survives so the buyer can retry after approval');
    assert.equal(row.authorized_at, null);
  });

  it('lets exactly one of two concurrent redemptions succeed', async () => {
    const { session, quoteId, grant } = await authorizableSession();

    const [left, right] = await Promise.all([
      authorize(session.session.session_id, grant, quoteId, 'authorize:race:left'),
      authorize(session.session.session_id, grant, quoteId, 'authorize:race:right'),
    ]);

    const statuses = [left.status, right.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409], 'exactly one concurrent redemption may succeed');

    const mandates = await sql<{ count: number }[]>`
      SELECT count(*)::integer AS count FROM opencommerce_mandates WHERE merchant_id = ${MERCHANT}
    `;
    assert.equal(mandates[0]?.count, 1, 'a race must never mint two Mandates');

    const accepted = await sql<{ count: number }[]>`
      SELECT count(*)::integer AS count FROM opencommerce_events
      WHERE merchant_id = ${MERCHANT} AND type = 'quote_accepted'
    `;
    assert.equal(accepted[0]?.count, 1, 'a race must never record two acceptances');
  });

  it('refuses authorization for an unknown Session', async () => {
    await publish();
    const session = await createSession();
    const response = await authorize('session:does-not-exist', session.authorization_grant ?? null, 'quote:whatever');
    assert.equal(response.status, 404);
  });
});

describe('legacy administrator Mandate route', () => {
  it('still issues without any buyer grant, auto-approving merchant review as before', async () => {
    await publish();
    const session = await createSession('session:legacy:admin');

    const response = await issueMandateRoute(
      new Request('http://test/mandates', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminPassword}`,
          'content-type': 'application/json',
          'idempotency-key': 'legacy:issue:1',
        },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ merchantId: MERCHANT, sessionId: session.session.session_id }) },
    );

    assert.equal(response.status, 200);
    const body = await response.json() as { mandate: { status: string }; events: readonly { type: string }[] };
    assert.equal(body.mandate.status, 'active');
    // Unchanged legacy behaviour: the administrator path issues the Quote
    // itself and records no buyer acceptance.
    assert.deepEqual(body.events.map((event) => event.type), ['quote_approved', 'mandate_issued']);

    const row = await authorizationRow(session.session.session_id);
    assert.equal(row.authorized_at, null, 'the administrator path is not a buyer authorization');
    assert.ok(row.authorization_grant_digest !== null, 'and it does not spend the buyer grant');
  });

  it('still refuses without administrator authorization, and a buyer grant is not a substitute', async () => {
    await publish();
    const session = await createSession('session:legacy:denied');

    const unauthenticated = await issueMandateRoute(
      new Request('http://test/mandates', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'legacy:denied:1' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ merchantId: MERCHANT, sessionId: session.session.session_id }) },
    );
    assert.equal(unauthenticated.status, 401);

    const withBuyerGrant = await issueMandateRoute(
      new Request('http://test/mandates', {
        method: 'POST',
        headers: {
          authorization: `Grant ${session.authorization_grant}`,
          'content-type': 'application/json',
          'idempotency-key': 'legacy:denied:2',
        },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ merchantId: MERCHANT, sessionId: session.session.session_id }) },
    );
    assert.equal(withBuyerGrant.status, 401, 'a buyer grant must never authenticate the administrator route');
  });
});
