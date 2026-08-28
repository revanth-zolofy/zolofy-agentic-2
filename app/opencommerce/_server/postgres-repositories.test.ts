import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import {
  acceptQuote,
  createEvent,
  doubtExecutionAttempt,
  assertValidExternalAssertion,
  digestExternalAssertionPayload,
  failExecutionAttempt,
  reserveExecutionAttempt,
  succeedExecutionAttempt,
  type CreateCommerceSessionResult,
  type CreateDraftQuoteResult,
  type CommerceContractV0,
} from '../../../packages/opencommerce-core/src/index';
import { toCommerceContractV0, type CoreAdapterReview } from '../_lib/core-adapter';
import type { CommerceContract, FieldProvenance } from '../_lib/types';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import {
  PostgresContractRepository,
  PostgresExternalAssertionRepository,
  PostgresEventRepository,
  PostgresExecutionRepository,
  PostgresMandateRepository,
  PostgresQuoteRepository,
  PostgresRepositoryError,
  PostgresSessionRepository,
} from './postgres-repositories';
import { operationFingerprint, runCoreTransaction, runDurableCoreTransaction } from './unit-of-work';
import { requireTestDatabaseUrl } from './test-database';

const databaseUrl = requireTestDatabaseUrl();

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

async function createPersistedSession(
  operationKey: string,
  sessionId: string,
  quoteId: string,
  inputs: Readonly<Record<string, unknown>> = { nights: 2 },
): Promise<CreateCommerceSessionResult> {
  const published = await publishContract(7, `${operationKey}:publish`);
  return createPersistedSessionAgainstContract(published, operationKey, sessionId, quoteId, inputs);
}

async function createPersistedSessionAgainstContract(
  published: CommerceContractV0,
  operationKey: string,
  sessionId: string,
  quoteId: string,
  inputs: Readonly<Record<string, unknown>> = { nights: 2 },
): Promise<CreateCommerceSessionResult> {
  return runCoreTransaction(sql, published.merchant_id, operationKey, ({ service }) =>
    service.createCommerceSession({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      contractVersion: published.version,
      contractHash: published.contract_hash,
      intent: 'Book a stay',
      inputs,
      sessionId,
      quoteId,
      now: Date.parse('2026-08-04T11:00:00.000Z'),
      operationKey,
    }));
}

/** Session -> Quote -> issued active Mandate, ready to execute. */
async function mandatedSession(slug: string) {
  const session = await createPersistedSession(
    `create:${slug}`,
    `session:${slug}`,
    `quote:${slug}`,
  );
  const merchantId = session.session.merchant_id;
  const issued = await runCoreTransaction(sql, merchantId, `issue:${slug}`, ({ service }) =>
    service.issueMandate({
      merchantId,
      sessionId: session.session.session_id,
      mandateId: `mandate:${slug}`,
      ttlSeconds: 900,
      operationKey: `issue:${slug}`,
      now: Date.parse('2026-08-04T11:01:00.000Z'),
    }));
  return {
    merchantId,
    sessionId: session.session.session_id,
    quoteId: session.session.quote_id as string,
    mandateId: issued.mandate.body.mandate_id,
    mandate: issued.mandate,
  };
}

before(async () => {
  await applyOpenCommerceMigrations(sql);
});

beforeEach(async () => {
  await sql`TRUNCATE opencommerce_merchant_assets, opencommerce_merchant_profiles, opencommerce_operations, opencommerce_events, opencommerce_executions, opencommerce_mandates, opencommerce_sessions, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
});

after(async () => {
  await sql.end();
});

afterEach(() => {
  delete process.env.MERCHANT_PRIVATE_KEY;
});

async function withSigningKey<T>(callback: () => Promise<T>): Promise<T> {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.MERCHANT_PRIVATE_KEY = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  try {
    return await callback();
  } finally {
    delete process.env.MERCHANT_PRIVATE_KEY;
  }
}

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

  it('persists a version/hash-bound Session across connections with ordered Session timeline', async () => {
    const result = await createPersistedSession('create:session:durable', 'session:durable', 'quote:session:durable');
    assert.equal(result.session.state, 'open');
    assert.equal(result.quote_result.status, 'created');
    if (result.quote_result.status !== 'created') return;
    assert.equal(result.session.quote_id, result.quote_result.quote.quote_id);

    const second = createOpenCommerceDatabase(databaseUrl, { max: 1 });
    try {
      const contracts = new PostgresContractRepository(second);
      const quotes = new PostgresQuoteRepository(second, contracts);
      const sessions = new PostgresSessionRepository(second, contracts, quotes);
      const events = new PostgresEventRepository(second);
      const stored = await sessions.getSession(result.session.merchant_id, result.session.session_id);
      assert.deepEqual(stored, result.session);
      assert.equal(await sessions.getSession('other-merchant', result.session.session_id), null);
      const timeline = await events.listSessionEvents(result.session.merchant_id, result.session.session_id);
      assert.deepEqual(timeline.map((event) => event.type), [
        'intent_received',
        'inputs_updated',
        'resolution_started',
        'quote_created',
        'merchant_review_requested',
      ]);
      assert.equal(timeline.every((event) => event.session_id === result.session.session_id), true);
      assert.deepEqual(await events.listSessionEvents('other-merchant', result.session.session_id), []);
    } finally {
      await second.end();
    }
  });

  it('enforces Session state transitions, immutable fields, and Quote linkage invariants', async () => {
    const result = await createPersistedSession('create:session:guards', 'session:guards', 'quote:session:guards');
    await assert.rejects(
      sql`
        UPDATE opencommerce_sessions
        SET state = 'resolving'
        WHERE merchant_id = ${result.session.merchant_id} AND session_id = ${result.session.session_id}
      `,
      /transition/i,
    );
    await assert.rejects(
      sql`
        UPDATE opencommerce_sessions
        SET contract_hash = 'sha256:0000000000000000000000000000000000000000000000000000000000000000'
        WHERE merchant_id = ${result.session.merchant_id} AND session_id = ${result.session.session_id}
      `,
      /immutable|violates/i,
    );

    const published = await new PostgresContractRepository(sql).getPublishedContract('demo-hotel');
    assert.ok(published);
    await assert.rejects(
      runCoreTransaction(sql, 'demo-hotel', 'create:session:bad-quote-link', async ({ sessions }) => {
        await sessions.createSession('demo-hotel', {
          session_id: 'session:bad-quote-link',
          merchant_id: 'demo-hotel',
          contract_id: published.contract_id,
          contract_version: published.version,
          contract_hash: published.contract_hash,
          intent_snapshot: 'Bad link',
          input_snapshot: { nights: 1 },
          state: 'resolving',
          created_at: '2026-08-04T11:12:00.000Z',
          updated_at: '2026-08-04T11:12:00.000Z',
        });
        await sessions.completeSession('demo-hotel', {
          session_id: 'session:bad-quote-link',
          merchant_id: 'demo-hotel',
          contract_id: published.contract_id,
          contract_version: published.version,
          contract_hash: published.contract_hash,
          intent_snapshot: 'Bad link',
          input_snapshot: { nights: 1 },
          quote_id: 'quote:does-not-exist',
          state: 'open',
          created_at: '2026-08-04T11:12:00.000Z',
          updated_at: '2026-08-04T11:12:00.000Z',
        });
      }),
      /Quote link|was not found|mismatch/i,
    );
  });

  it('rolls back Session, Quote, Events, and receipt on injected Session create failure', async () => {
    const published = await publishContract();
    await assert.rejects(
      runDurableCoreTransaction<CreateCommerceSessionResult>(
        sql,
        published.merchant_id,
        'create:session:rollback',
        {
          operationType: 'create_session',
          requestFingerprint: operationFingerprint({
            merchant_id: published.merchant_id,
            contract_id: published.contract_id,
            contract_version: published.version,
            contract_hash: published.contract_hash,
            intent_snapshot: 'Rollback',
            input_snapshot: { nights: 2 },
          }),
          resultType: 'create_commerce_session_result',
          resultReference: (result) => result.session.session_id,
        },
        ({ service }) => service.createCommerceSession({
          merchantId: published.merchant_id,
          contractId: published.contract_id,
          contractVersion: published.version,
          contractHash: published.contract_hash,
          intent: 'Rollback',
          inputs: { nights: 2 },
          sessionId: 'session:rollback',
          quoteId: 'quote:rollback-session',
          now: Date.parse('2026-08-04T11:00:00.000Z'),
          operationKey: 'create:session:rollback',
        }),
        {
          events: {
            beforeAppend(event) {
              if (event.type === 'quote_created') throw new Error('injected Session rollback');
            },
          },
        },
      ),
      /injected Session rollback/,
    );
    const counts = await sql<{ sessions: number; quotes: number; events: number; operations: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM opencommerce_sessions) AS sessions,
        (SELECT count(*)::integer FROM opencommerce_quotes) AS quotes,
        (SELECT count(*)::integer FROM opencommerce_events) AS events,
        (SELECT count(*)::integer FROM opencommerce_operations) AS operations
    `;
    assert.deepEqual(counts[0], { sessions: 0, quotes: 0, events: 0, operations: 0 });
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
      runDurableCoreTransaction<CreateDraftQuoteResult>(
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
    const create = () => runDurableCoreTransaction<CreateDraftQuoteResult>(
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

  it('prevents tampering with stored Session JSON', async () => {
    const result = await createPersistedSession('create:session:tamper', 'session:tamper', 'quote:session:tamper');
    await assert.rejects(
      sql`
        UPDATE opencommerce_sessions
        SET document = jsonb_set(document, '{intent_snapshot}', '"changed"'::jsonb, false)
        WHERE merchant_id = ${result.session.merchant_id} AND session_id = ${result.session.session_id}
      `,
      /immutable|check constraint/i,
    );
    assert.deepEqual(
      await new PostgresSessionRepository(sql).getSession(result.session.merchant_id, result.session.session_id),
      result.session,
    );
  });

  it('persists opaque ExternalAssertions, replays identical content, and rejects conflicts', async () => {
    const session = await createPersistedSession(
      'create:assertion:replay',
      'session:assertion:replay',
      'quote:assertion:replay',
    );
    const payload = { source_reference: 'provider-ref-42', availability: { units: 1 } };
    const assertion = assertValidExternalAssertion({
      assertion_id: 'assertion:replay',
      merchant_id: session.session.merchant_id,
      session_id: session.session.session_id,
      provider: 'Provider Gateway / opaque',
      assertion_type: 'provider.availability.snapshot',
      payload,
      payload_digest: await digestExternalAssertionPayload(payload),
      received_at: '2026-08-28T10:00:00.000Z',
      provider_asserted_at: '2026-08-28T09:59:00.000Z',
    });
    const repository = new PostgresExternalAssertionRepository(sql);
    const first = await repository.putAssertion(session.session.merchant_id, assertion);
    assert.equal(first.provider, assertion.provider);
    assert.equal(first.assertion_type, assertion.assertion_type);
    assert.equal(first.provider_asserted_at, assertion.provider_asserted_at);
    assert.equal(first.valid_until, undefined);
    assert.deepEqual(
      await repository.putAssertion(session.session.merchant_id, assertion),
      first,
    );
    assert.equal(
      (await repository.listSessionAssertions(session.session.merchant_id, session.session.session_id)).length,
      1,
    );

    await assert.rejects(
      repository.putAssertion(session.session.merchant_id, assertValidExternalAssertion({
        ...assertion,
        provider: 'Another opaque provider',
      })),
      (error: unknown) => error instanceof PostgresRepositoryError
        && error.code === 'EXTERNAL_ASSERTION_CONFLICT',
    );
    await assert.rejects(
      sql`UPDATE opencommerce_external_assertions
          SET payload = '{"altered":true}'::jsonb
          WHERE merchant_id = ${session.session.merchant_id} AND assertion_id = ${assertion.assertion_id}`,
      /immutable/i,
    );
  });

  it('requires an ExternalAssertion supersession target in the same merchant Session', async () => {
    const firstSession = await createPersistedSession(
      'create:assertion:supersession:first',
      'session:assertion:supersession:first',
      'quote:assertion:supersession:first',
    );
    const otherSession = await createPersistedSession(
      'create:assertion:supersession:other',
      'session:assertion:supersession:other',
      'quote:assertion:supersession:other',
    );
    const repository = new PostgresExternalAssertionRepository(sql);
    const payload = { revision: 1 };
    const base = assertValidExternalAssertion({
      assertion_id: 'assertion:supersession:base',
      merchant_id: firstSession.session.merchant_id,
      session_id: firstSession.session.session_id,
      provider: 'provider.example',
      assertion_type: 'example.snapshot',
      payload,
      payload_digest: await digestExternalAssertionPayload(payload),
      received_at: '2026-08-28T10:00:00.000Z',
      valid_until: '2026-08-28T10:15:00.000Z',
    });
    await repository.putAssertion(base.merchant_id, base);

    const replacementPayload = { revision: 2 };
    const successor = assertValidExternalAssertion({
      ...base,
      assertion_id: 'assertion:supersession:next',
      payload: replacementPayload,
      payload_digest: await digestExternalAssertionPayload(replacementPayload),
      received_at: '2026-08-28T10:01:00.000Z',
      supersedes_assertion_id: base.assertion_id,
    });
    assert.equal(
      (await repository.putAssertion(base.merchant_id, successor)).supersedes_assertion_id,
      base.assertion_id,
    );

    await assert.rejects(
      repository.putAssertion(base.merchant_id, assertValidExternalAssertion({
        ...successor,
        assertion_id: 'assertion:supersession:missing',
        supersedes_assertion_id: 'assertion:missing',
      })),
      (error: unknown) => error instanceof PostgresRepositoryError
        && error.code === 'EXTERNAL_ASSERTION_SUPERSESSION_INVALID',
    );
    await assert.rejects(
      repository.putAssertion(base.merchant_id, assertValidExternalAssertion({
        ...successor,
        assertion_id: 'assertion:supersession:cross-session',
        session_id: otherSession.session.session_id,
        supersedes_assertion_id: base.assertion_id,
      })),
      (error: unknown) => error instanceof PostgresRepositoryError
        && error.code === 'EXTERNAL_ASSERTION_SUPERSESSION_INVALID',
    );
  });

  it('persists an execution attempt bound to its exact Mandate across connections', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:durable');
      const reserved = await runCoreTransaction(sql, ctx.merchantId, 'exec:op:durable', ({ service }) =>
        service.reserveExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:durable:1',
          adapterId: 'mock',
          operationKey: 'exec:op:durable',
          now: Date.parse('2026-08-04T11:02:00.000Z'),
        }));

      const second = createOpenCommerceDatabase(databaseUrl, { max: 1 });
      try {
        const executions = new PostgresExecutionRepository(second);
        const stored = await executions.getExecution(ctx.merchantId, 'exec:durable:1');
        assert.deepEqual(stored, reserved.execution);
        assert.equal(stored?.state, 'pending');
        assert.equal(stored?.mandate_id, ctx.mandateId);
        assert.equal(stored?.session_id, ctx.sessionId);
        assert.equal(stored?.total.amount_minor, ctx.mandate.body.total.amount_minor);
        // Tenant scoping.
        assert.equal(await executions.getExecution('other-merchant', 'exec:durable:1'), null);
        assert.deepEqual(await executions.listSessionExecutions('other-merchant', ctx.sessionId), []);
      } finally {
        await second.end();
      }
    });
  });

  it('allows only one open execution attempt per Mandate', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:oneopen');
      await runCoreTransaction(sql, ctx.merchantId, 'exec:op:oneopen:1', ({ service }) =>
        service.reserveExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:oneopen:1',
          adapterId: 'mock',
          operationKey: 'exec:op:oneopen:1',
          now: Date.parse('2026-08-04T11:02:00.000Z'),
        }));

      // Through the service: refused before touching the database.
      await assert.rejects(
        runCoreTransaction(sql, ctx.merchantId, 'exec:op:oneopen:2', ({ service }) =>
          service.reserveExecution({
            merchantId: ctx.merchantId,
            sessionId: ctx.sessionId,
            mandateId: ctx.mandateId,
            executionAttemptId: 'exec:oneopen:2',
            adapterId: 'mock',
            operationKey: 'exec:op:oneopen:2',
            now: Date.parse('2026-08-04T11:03:00.000Z'),
          })),
        /already in flight|EXECUTION_OPEN_CONFLICT/i,
      );

      // Straight past the service, the partial unique index still fails closed.
      await assert.rejects(
        sql`
          INSERT INTO opencommerce_executions (
            merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
            contract_id, contract_version, contract_hash, adapter_id, currency,
            total_amount_minor, state, reconcile_count, document, created_at, updated_at
          )
          SELECT merchant_id, 'exec:oneopen:direct', session_id, quote_id, mandate_id,
                 contract_id, contract_version, contract_hash, adapter_id, currency,
                 total_amount_minor, 'pending', 0,
                 jsonb_set(document, '{execution_attempt_id}', '"exec:oneopen:direct"'::jsonb, false),
                 created_at, updated_at
          FROM opencommerce_executions
          WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = 'exec:oneopen:1'
        `,
        /duplicate key|unique/i,
      );
    });
  });

  it('keeps holding the Mandate while an attempt is in doubt, then releases it on definite failure', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:doubt');
      await runCoreTransaction(sql, ctx.merchantId, 'exec:op:doubt', ({ service }) =>
        service.reserveExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:doubt:1',
          adapterId: 'mock',
          operationKey: 'exec:op:doubt',
          now: Date.parse('2026-08-04T11:02:00.000Z'),
        }));
      await runCoreTransaction(sql, ctx.merchantId, 'exec:op:doubt', ({ service }) =>
        service.finalizeExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:doubt:1',
          outcome: { status: 'in_doubt', failure_code: 'mock_timeout', failure_reason: 'no answer' },
          operationKey: 'exec:op:doubt',
          now: Date.parse('2026-08-04T11:02:05.000Z'),
        }));

      const doubted = await new PostgresExecutionRepository(sql).getExecution(ctx.merchantId, 'exec:doubt:1');
      assert.equal(doubted?.state, 'in_doubt');
      // Mandate untouched by an unknown outcome.
      assert.equal(
        (await new PostgresMandateRepository(sql).getMandate(ctx.merchantId, ctx.mandateId))?.status,
        'active',
      );
      // Still holding: no new attempt may be reserved.
      await assert.rejects(
        runCoreTransaction(sql, ctx.merchantId, 'exec:op:doubt:retry', ({ service }) =>
          service.reserveExecution({
            merchantId: ctx.merchantId,
            sessionId: ctx.sessionId,
            mandateId: ctx.mandateId,
            executionAttemptId: 'exec:doubt:2',
            adapterId: 'mock',
            operationKey: 'exec:op:doubt:retry',
            now: Date.parse('2026-08-04T11:03:00.000Z'),
          })),
        /in doubt|EXECUTION_OPEN_CONFLICT/i,
      );

      // Reconciled to a definite failure: the hold is released.
      const resolved = await runCoreTransaction(sql, ctx.merchantId, 'exec:op:reconcile', ({ service }) =>
        service.reconcileExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:doubt:1',
          outcome: { status: 'failed', failure_code: 'not_found', failure_reason: 'no provider record' },
          operationKey: 'exec:op:reconcile',
          now: Date.parse('2026-08-04T11:04:00.000Z'),
        }));
      assert.equal(resolved.execution.state, 'failed');
      assert.equal(resolved.execution.reconcile_count, 1);

      const retried = await runCoreTransaction(sql, ctx.merchantId, 'exec:op:doubt:retry2', ({ service }) =>
        service.reserveExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:doubt:3',
          adapterId: 'mock',
          operationKey: 'exec:op:doubt:retry2',
          now: Date.parse('2026-08-04T11:05:00.000Z'),
        }));
      assert.equal(retried.execution.state, 'pending');
    });
  });

  it('consumes the Mandate exactly once when an attempt succeeds', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:success');
      await runCoreTransaction(sql, ctx.merchantId, 'exec:op:success', ({ service }) =>
        service.reserveExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:success:1',
          adapterId: 'mock',
          operationKey: 'exec:op:success',
          now: Date.parse('2026-08-04T11:02:00.000Z'),
        }));
      const done = await runCoreTransaction(sql, ctx.merchantId, 'exec:op:success', ({ service }) =>
        service.finalizeExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:success:1',
          outcome: { status: 'succeeded', provider_reference: 'mock:exec:success:1' },
          operationKey: 'exec:op:success',
          now: Date.parse('2026-08-04T11:02:05.000Z'),
        }));

      assert.equal(done.execution.state, 'succeeded');
      assert.equal(
        (await new PostgresMandateRepository(sql).getMandate(ctx.merchantId, ctx.mandateId))?.status,
        'consumed',
      );
      const consumedEvents = await sql<{ readonly count: string }[]>`
        SELECT count(*)::text AS count FROM opencommerce_events
        WHERE merchant_id = ${ctx.merchantId} AND type = 'mandate_consumed'
      `;
      assert.equal(consumedEvents[0]?.count, '1');

      // A consumed Mandate can never be executed again.
      await assert.rejects(
        runCoreTransaction(sql, ctx.merchantId, 'exec:op:success:again', ({ service }) =>
          service.reserveExecution({
            merchantId: ctx.merchantId,
            sessionId: ctx.sessionId,
            mandateId: ctx.mandateId,
            executionAttemptId: 'exec:success:2',
            adapterId: 'mock',
            operationKey: 'exec:op:success:again',
            now: Date.parse('2026-08-04T11:06:00.000Z'),
          })),
        /consumed|MANDATE_NOT_ACTIVE/i,
      );
    });
  });

  it('finalizes and consumes the Mandate at the real database CAS/trigger layer after its nominal TTL has elapsed', async () => {
    await withSigningKey(async () => {
      // Shortest legal TTL: issued now, expires two seconds later.
      const session = await createPersistedSession('create:exec:ttl:db', 'session:exec:ttl:db', 'quote:exec:ttl:db');
      const merchantId = session.session.merchant_id;
      const issuedAt = Date.parse('2026-08-04T11:01:00.000Z');
      const issued = await runCoreTransaction(sql, merchantId, 'issue:exec:ttl:db', ({ service }) =>
        service.issueMandate({
          merchantId,
          sessionId: session.session.session_id,
          mandateId: 'mandate:exec:ttl:db',
          ttlSeconds: 2,
          operationKey: 'issue:exec:ttl:db',
          now: issuedAt,
        }));
      const mandateExpiresAt = Date.parse(issued.mandate.body.expires_at);
      assert.equal(mandateExpiresAt, issuedAt + 2_000);

      const reserveAt = issuedAt + 1_000;
      assert.ok(reserveAt < mandateExpiresAt);
      const reserved = await runCoreTransaction(sql, merchantId, 'exec:op:ttl:db', ({ service }) =>
        service.reserveExecution({
          merchantId,
          sessionId: session.session.session_id,
          mandateId: issued.mandate.body.mandate_id,
          executionAttemptId: 'exec:ttl:db:1',
          adapterId: 'mock',
          operationKey: 'exec:op:ttl:db',
          now: reserveAt,
        }));
      assert.equal(reserved.execution.state, 'pending');

      // Finalize arrives well after the Mandate's nominal expiry.
      const finalizeAt = mandateExpiresAt + 60_000;
      const done = await runCoreTransaction(sql, merchantId, 'exec:op:ttl:db', ({ service }) =>
        service.finalizeExecution({
          merchantId,
          sessionId: session.session.session_id,
          mandateId: issued.mandate.body.mandate_id,
          executionAttemptId: 'exec:ttl:db:1',
          outcome: { status: 'succeeded', provider_reference: 'mock:exec:ttl:db:1' },
          operationKey: 'exec:op:ttl:db',
          now: finalizeAt,
        }));

      assert.equal(done.execution.state, 'succeeded');
      assert.equal(done.mandate?.status, 'consumed');
      assert.equal(done.mandate?.consumed_at, new Date(finalizeAt).toISOString());
      assert.notEqual(done.mandate?.consumed_at, reserved.execution.created_at);

      // Read back through a second connection: durable, not an artifact of the
      // same in-process transaction.
      const second = createOpenCommerceDatabase(databaseUrl, { max: 1 });
      try {
        const storedMandate = await new PostgresMandateRepository(second).getMandate(merchantId, issued.mandate.body.mandate_id);
        assert.equal(storedMandate?.status, 'consumed');
        assert.equal(storedMandate?.consumed_at, new Date(finalizeAt).toISOString());
        const storedExecution = await new PostgresExecutionRepository(second).getExecution(merchantId, 'exec:ttl:db:1');
        assert.equal(storedExecution?.state, 'succeeded');
      } finally {
        await second.end();
      }
    });
  });

  it('proves the CAS path: pending legitimately transitions to succeeded, failed, and in_doubt through the repository, while every other mutation is rejected', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:cas');
      const executions = new PostgresExecutionRepository(sql);

      async function reserveDirect(executionAttemptId: string) {
        const attempt = reserveExecutionAttempt({
          executionAttemptId,
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          quoteId: ctx.mandate.body.quote_id,
          mandateId: ctx.mandateId,
          contractId: ctx.mandate.body.contract_id,
          contractVersion: ctx.mandate.body.contract_version,
          contractHash: ctx.mandate.body.contract_hash,
          adapterId: 'mock',
          total: ctx.mandate.body.total,
          now: Date.parse('2026-08-04T11:02:00.000Z'),
        });
        await executions.putExecution(ctx.merchantId, attempt);
        return attempt;
      }

      // Each of the three legal single-dispatch outcomes, proven directly
      // against the repository/CAS path (bypassing the Core service layer),
      // using a fresh attempt per outcome since a terminal row frees the
      // Mandate's one-open-attempt slot for the next.

      const toSucceed = await reserveDirect('exec:cas:succeed');
      await executions.transitionExecution(ctx.merchantId, succeedExecutionAttempt(toSucceed, {
        providerReference: 'mock:exec:cas:succeed',
        now: Date.parse('2026-08-04T11:02:05.000Z'),
      }));
      assert.equal((await executions.getExecution(ctx.merchantId, 'exec:cas:succeed'))?.state, 'succeeded');

      const toFail = await reserveDirect('exec:cas:fail');
      await executions.transitionExecution(ctx.merchantId, failExecutionAttempt(toFail, {
        failureCode: 'card_declined',
        failureReason: 'Issuer declined',
        now: Date.parse('2026-08-04T11:02:05.000Z'),
      }));
      assert.equal((await executions.getExecution(ctx.merchantId, 'exec:cas:fail'))?.state, 'failed');

      const toDoubt = await reserveDirect('exec:cas:doubt');
      await executions.transitionExecution(ctx.merchantId, doubtExecutionAttempt(toDoubt, {
        failureCode: 'mock_timeout',
        failureReason: 'No response',
        now: Date.parse('2026-08-04T11:02:05.000Z'),
      }));
      assert.equal((await executions.getExecution(ctx.merchantId, 'exec:cas:doubt'))?.state, 'in_doubt');

      // in_doubt still holds the Mandate's one-open-attempt slot until it is
      // itself resolved: prove that reconciliation CAS too (in_doubt -> failed),
      // through the same repository path, which releases the slot.
      await assert.rejects(
        reserveDirect('exec:cas:blocked-by-doubt'),
        (error) => error instanceof PostgresRepositoryError && error.code === 'EXECUTION_OPEN_CONFLICT',
      );
      const doubted = await executions.getExecution(ctx.merchantId, 'exec:cas:doubt');
      await executions.transitionExecution(ctx.merchantId, failExecutionAttempt(doubted!, {
        failureCode: 'not_found',
        failureReason: 'No provider record',
        now: Date.parse('2026-08-04T11:02:10.000Z'),
      }));
      assert.equal((await executions.getExecution(ctx.merchantId, 'exec:cas:doubt'))?.state, 'failed');

      // Now the negative side: a fresh pending attempt rejects every mutation
      // that is not one of the three legal transitions above. Precisely: it is
      // NOT that a pending row admits no UPDATE whatsoever — the transition
      // trigger only requires NEW.state to land in succeeded/failed/in_doubt.
      // An UPDATE that leaves state at 'pending' (including a true no-op) is
      // itself what gets rejected, alongside any identity/binding tamper.
      const guarded = await reserveDirect('exec:cas:guard');
      const id = guarded.execution_attempt_id;
      for (const mutation of [
        // A true no-op: state implicitly stays 'pending', which fails the trigger.
        sql`UPDATE opencommerce_executions SET document = document WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        // Explicitly re-asserting pending is likewise not a transition.
        sql`UPDATE opencommerce_executions SET state = 'pending' WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        sql`UPDATE opencommerce_executions SET mandate_id = 'mandate:other' WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        sql`UPDATE opencommerce_executions SET adapter_id = 'other' WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        sql`UPDATE opencommerce_executions SET total_amount_minor = 1 WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        sql`UPDATE opencommerce_executions SET created_at = now() WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        // A pending attempt may not invent a reconciliation.
        sql`UPDATE opencommerce_executions SET state = 'in_doubt', reconcile_count = 1 WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
        // A legal-looking transition target still needs a shape-consistent row:
        // succeeded requires a provider reference, which the CHECK enforces.
        sql`UPDATE opencommerce_executions SET state = 'succeeded', succeeded_at = now(), updated_at = now() WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = ${id}`,
      ]) {
        await assert.rejects(mutation, /immutable|Invalid OpenCommerce execution|reconcile_count|check constraint/i);
      }
      // Untouched by every rejected mutation above.
      assert.equal((await executions.getExecution(ctx.merchantId, id))?.state, 'pending');

      // And once terminal, the CAS refuses even a well-formed transition: the
      // repository's WHERE state IN ('pending','in_doubt') simply matches no
      // row, so a second "legitimate" outcome for an already-succeeded attempt
      // fails closed rather than silently overwriting history.
      await assert.rejects(
        executions.transitionExecution(ctx.merchantId, failExecutionAttempt(toSucceed, {
          failureCode: 'x',
          failureReason: 'y',
          now: Date.parse('2026-08-04T11:02:10.000Z'),
        })),
        (error) => error instanceof PostgresRepositoryError && error.code === 'EXECUTION_IMMUTABLE',
      );
    });
  });

  it('fails closed on a tampered stored execution document', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:tamper');
      await runCoreTransaction(sql, ctx.merchantId, 'exec:op:tamper', ({ service }) =>
        service.reserveExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:tamper:1',
          adapterId: 'mock',
          operationKey: 'exec:op:tamper',
          now: Date.parse('2026-08-04T11:02:00.000Z'),
        }));

      // A pending row admits no UPDATE at all: the transition guard fires first.
      await assert.rejects(
        sql`
          UPDATE opencommerce_executions
          SET document = jsonb_set(document, '{total,amount_minor}', '1'::jsonb, false)
          WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = 'exec:tamper:1'
        `,
        /Invalid OpenCommerce execution transition/i,
      );

      // Move it to in_doubt, where in_doubt -> in_doubt is a legal reconciliation,
      // so the document/column CHECK and Core reconstruction can be reached.
      await runCoreTransaction(sql, ctx.merchantId, 'exec:op:tamper', ({ service }) =>
        service.finalizeExecution({
          merchantId: ctx.merchantId,
          sessionId: ctx.sessionId,
          mandateId: ctx.mandateId,
          executionAttemptId: 'exec:tamper:1',
          outcome: { status: 'in_doubt', failure_code: 'mock_timeout', failure_reason: 'no answer' },
          operationKey: 'exec:op:tamper',
          now: Date.parse('2026-08-04T11:02:05.000Z'),
        }));

      // A document inconsistent with its projected columns is rejected outright.
      await assert.rejects(
        sql`
          UPDATE opencommerce_executions
          SET document = jsonb_set(document, '{total,amount_minor}', '1'::jsonb, false),
              reconcile_count = reconcile_count + 1
          WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = 'exec:tamper:1'
        `,
        /check constraint|violates/i,
      );

      // A document consistent with every column but carrying an extra field slips
      // past SQL and must still fail Core reconstruction on read.
      await sql`
        UPDATE opencommerce_executions
        SET document = jsonb_set(
              document || '{"sneaky": true}'::jsonb,
              '{reconcile_count}',
              to_jsonb(reconcile_count + 1),
              false
            ),
            reconcile_count = reconcile_count + 1
        WHERE merchant_id = ${ctx.merchantId} AND execution_attempt_id = 'exec:tamper:1'
      `;
      await assert.rejects(
        new PostgresExecutionRepository(sql).getExecution(ctx.merchantId, 'exec:tamper:1'),
        /unknown fields|malformed|differs/i,
      );
    });
  });

  it('rejects execution events without exact Mandate correlation', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:events');
      await assert.rejects(
        sql`
          INSERT INTO opencommerce_events (
            merchant_id, event_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
          ) VALUES (
            ${ctx.merchantId}, 'event:exec:bad', ${ctx.sessionId}, null, ${ctx.mandateId},
            'execution_requested', '{}'::jsonb, '2026-08-04T11:02:00.000Z', 'exec-bad-correlation'
          )
        `,
        /correlation|check constraint|violates/i,
      );
    });
  });

  it('serializes concurrent reservations for one Mandate into a single open attempt', async () => {
    await withSigningKey(async () => {
      const ctx = await mandatedSession('exec:race');
      const attempt = (suffix: string) =>
        runCoreTransaction(sql, ctx.merchantId, `exec:op:race:${suffix}`, ({ service }) =>
          service.reserveExecution({
            merchantId: ctx.merchantId,
            sessionId: ctx.sessionId,
            mandateId: ctx.mandateId,
            executionAttemptId: `exec:race:${suffix}`,
            adapterId: 'mock',
            operationKey: `exec:op:race:${suffix}`,
            now: Date.parse('2026-08-04T11:02:00.000Z'),
          }));

      const results = await Promise.allSettled([attempt('a'), attempt('b'), attempt('c')]);
      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      const rows = await sql<{ readonly count: string }[]>`
        SELECT count(*)::text AS count FROM opencommerce_executions
        WHERE merchant_id = ${ctx.merchantId} AND mandate_id = ${ctx.mandateId}
      `;
      assert.equal(rows[0]?.count, '1');
    });
  });

  it('persists an exact Session/Quote/Contract/amount-bound Mandate across connections', async () => {
    await withSigningKey(async () => {
      const session = await createPersistedSession('create:mandate:durable', 'session:mandate:durable', 'quote:mandate:durable');
      const issued = await runCoreTransaction(sql, session.session.merchant_id, 'issue:mandate:durable', ({ service }) =>
        service.issueMandate({
          merchantId: session.session.merchant_id,
          sessionId: session.session.session_id,
          mandateId: 'mandate:durable',
          ttlSeconds: 300,
          operationKey: 'issue:mandate:durable',
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));

      const second = createOpenCommerceDatabase(databaseUrl, { max: 1 });
      try {
        const stored = await new PostgresMandateRepository(second).getMandate('demo-hotel', issued.mandate.body.mandate_id);
        assert.deepEqual(stored, issued.mandate);
        assert.equal(stored?.body.session_id, session.session.session_id);
        assert.equal(stored?.body.quote_id, session.session.quote_id);
        assert.equal(stored?.body.total.amount_minor, issued.mandate.body.total.amount_minor);
        assert.equal(await new PostgresMandateRepository(second).getMandate('other-merchant', issued.mandate.body.mandate_id), null);
      } finally {
        await second.end();
      }
    });
  });

  it('makes stored Mandate identity, body, signature, and bindings immutable', async () => {
    await withSigningKey(async () => {
      const session = await createPersistedSession('create:mandate:immutable', 'session:mandate:immutable', 'quote:mandate:immutable');
      const issued = await runCoreTransaction(sql, session.session.merchant_id, 'issue:mandate:immutable', ({ service }) =>
        service.issueMandate({
          merchantId: session.session.merchant_id,
          sessionId: session.session.session_id,
          mandateId: 'mandate:immutable',
          ttlSeconds: 300,
          operationKey: 'issue:mandate:immutable',
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));

      await assert.rejects(
        sql`
          UPDATE opencommerce_mandates
          SET body = jsonb_set(body, '{quote_id}', '"quote:tampered"'::jsonb, false)
          WHERE merchant_id = 'demo-hotel' AND mandate_id = ${issued.mandate.body.mandate_id}
        `,
        /immutable|check constraint/i,
      );
      await assert.rejects(
        sql`
          UPDATE opencommerce_mandates
          SET contract_hash = 'sha256:0000000000000000000000000000000000000000000000000000000000000000'
          WHERE merchant_id = 'demo-hotel' AND mandate_id = ${issued.mandate.body.mandate_id}
        `,
        /immutable|violates/i,
      );
    });
  });

  it('rejects Mandates not bound to the exact Session Quote tuple or exact Quote price', async () => {
    await withSigningKey(async () => {
      const first = await createPersistedSession('create:mandate:binding:a', 'session:mandate:binding:a', 'quote:mandate:binding:a');
      const published = await new PostgresContractRepository(sql).getPublishedContract('demo-hotel');
      assert.ok(published);
      const second = await createPersistedSessionAgainstContract(
        published,
        'create:mandate:binding:b',
        'session:mandate:binding:b',
        'quote:mandate:binding:b',
        { nights: 3 },
      );
      const issued = await runCoreTransaction(sql, first.session.merchant_id, 'issue:mandate:binding:a', ({ service }) =>
        service.issueMandate({
          merchantId: first.session.merchant_id,
          sessionId: first.session.session_id,
          mandateId: 'mandate:binding:base',
          ttlSeconds: 300,
          operationKey: 'issue:mandate:binding:a',
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));
      const base = issued.mandate.body;
      const expiredAt = new Date(Date.parse(base.issued_at) + 1_000).toISOString();
      const secondQuote = second.quote_result.status === 'created' ? second.quote_result.quote : null;
      assert.ok(secondQuote);

      const mismatchedTupleBody = {
        ...base,
        mandate_id: 'mandate:bad:tuple',
        quote_id: secondQuote.quote_id,
        total: secondQuote.total,
      };
      await assert.rejects(
        sql`
          INSERT INTO opencommerce_mandates (
            merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
            contract_hash, currency, total_amount_minor, body, body_digest,
            merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
            consumed_at, expired_at, revoked_at
          ) VALUES (
            'demo-hotel', 'mandate:bad:tuple', ${first.session.session_id}, ${secondQuote.quote_id},
            ${base.contract_id}, ${base.contract_version}, ${base.contract_hash}, ${secondQuote.total.currency},
            ${secondQuote.total.amount_minor}, ${sql.json(mismatchedTupleBody as never)}, ${issued.mandate.body_digest},
            ${issued.mandate.merchant_authorization}, 'expired', ${base.issued_at}, ${base.expires_at},
            ${base.issued_at}, ${expiredAt}, null, ${expiredAt}, null
          )
        `,
        /foreign key|violates/i,
      );

      const wrongPriceBody = {
        ...base,
        mandate_id: 'mandate:bad:price',
        total: { ...base.total, amount_minor: base.total.amount_minor + 1 },
      };
      await assert.rejects(
        sql`
          INSERT INTO opencommerce_mandates (
            merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
            contract_hash, currency, total_amount_minor, body, body_digest,
            merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
            consumed_at, expired_at, revoked_at
          ) VALUES (
            'demo-hotel', 'mandate:bad:price', ${base.session_id}, ${base.quote_id},
            ${base.contract_id}, ${base.contract_version}, ${base.contract_hash}, ${base.total.currency},
            ${base.total.amount_minor + 1}, ${sql.json(wrongPriceBody as never)}, ${issued.mandate.body_digest},
            ${issued.mandate.merchant_authorization}, 'expired', ${base.issued_at}, ${base.expires_at},
            ${base.issued_at}, ${expiredAt}, null, ${expiredAt}, null
          )
        `,
        /foreign key|violates/i,
      );
    });
  });

  it('rejects direct Mandate inserts with missing required body fields', async () => {
    await withSigningKey(async () => {
      const session = await createPersistedSession('create:mandate:missing-body', 'session:mandate:missing-body', 'quote:mandate:missing-body');
      const issued = await runCoreTransaction(sql, session.session.merchant_id, 'issue:mandate:missing-body', ({ service }) =>
        service.issueMandate({
          merchantId: session.session.merchant_id,
          sessionId: session.session.session_id,
          mandateId: 'mandate:missing-body:base',
          ttlSeconds: 300,
          operationKey: 'issue:mandate:missing-body',
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));
      const base = issued.mandate.body;
      const expiredAt = new Date(Date.parse(base.issued_at) + 1_000).toISOString();
      const insert = (mandateId: string, body: Record<string, unknown>) => sql`
        INSERT INTO opencommerce_mandates (
          merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
          contract_hash, currency, total_amount_minor, body, body_digest,
          merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
          consumed_at, expired_at, revoked_at
        ) VALUES (
          'demo-hotel', ${mandateId}, ${base.session_id}, ${base.quote_id},
          ${base.contract_id}, ${base.contract_version}, ${base.contract_hash}, ${base.total.currency},
          ${base.total.amount_minor}, ${sql.json(body as never)}, ${issued.mandate.body_digest},
          ${issued.mandate.merchant_authorization}, 'expired', ${base.issued_at}, ${base.expires_at},
          ${base.issued_at}, ${expiredAt}, null, ${expiredAt}, null
        )
      `;
      const missingQuoteId = { ...base, mandate_id: 'mandate:missing-body:quote' } as Record<string, unknown>;
      delete missingQuoteId.quote_id;
      await assert.rejects(
        insert('mandate:missing-body:quote', missingQuoteId),
        /check constraint|violates/i,
      );

      const missingTotalAmount = {
        ...base,
        mandate_id: 'mandate:missing-body:total',
        total: { currency: base.total.currency },
      };
      await assert.rejects(
        insert('mandate:missing-body:total', missingTotalAmount),
        /check constraint|violates/i,
      );
    });
  });

  it('rejects Mandate lifecycle Events without exact Mandate Session/Quote correlation', async () => {
    await withSigningKey(async () => {
      const first = await createPersistedSession('create:mandate:event:a', 'session:mandate:event:a', 'quote:mandate:event:a');
      const published = await new PostgresContractRepository(sql).getPublishedContract('demo-hotel');
      assert.ok(published);
      const second = await createPersistedSessionAgainstContract(
        published,
        'create:mandate:event:b',
        'session:mandate:event:b',
        'quote:mandate:event:b',
        { nights: 3 },
      );
      const issued = await runCoreTransaction(sql, first.session.merchant_id, 'issue:mandate:event:a', ({ service }) =>
        service.issueMandate({
          merchantId: first.session.merchant_id,
          sessionId: first.session.session_id,
          mandateId: 'mandate:event:base',
          ttlSeconds: 300,
          operationKey: 'issue:mandate:event:a',
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));
      const secondQuoteId = second.session.quote_id;
      assert.ok(secondQuoteId);

      await assert.rejects(
        sql`
          INSERT INTO opencommerce_events (
            merchant_id, event_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
          ) VALUES (
            'demo-hotel', 'event:mandate:missing-correlation', null, null, ${issued.mandate.body.mandate_id},
            'mandate_expired', '{"status":"expired"}'::jsonb, '2026-08-04T11:02:00.000Z', 'event:mandate:missing-correlation'
          )
        `,
        /check constraint|violates/i,
      );
      await assert.rejects(
        sql`
          INSERT INTO opencommerce_events (
            merchant_id, event_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
          ) VALUES (
            'demo-hotel', 'event:mandate:wrong-correlation', ${second.session.session_id}, ${secondQuoteId},
            ${issued.mandate.body.mandate_id}, 'mandate_revoked', '{"status":"revoked"}'::jsonb,
            '2026-08-04T11:02:00.000Z', 'event:mandate:wrong-correlation'
          )
        `,
        /foreign key|violates/i,
      );
    });
  });

  it('serializes concurrent different-operation-key Mandate issuance into one active Mandate', async () => {
    await withSigningKey(async () => {
      const session = await createPersistedSession('create:mandate:concurrent', 'session:mandate:concurrent', 'quote:mandate:concurrent');
      const issue = (operationKey: string, mandateId: string) => runCoreTransaction(sql, 'demo-hotel', operationKey, ({ service }) =>
        service.issueMandate({
          merchantId: 'demo-hotel',
          sessionId: session.session.session_id,
          mandateId,
          ttlSeconds: 300,
          operationKey,
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));

      const results = await Promise.allSettled([
        issue('issue:mandate:concurrent:a', 'mandate:concurrent:a'),
        issue('issue:mandate:concurrent:b', 'mandate:concurrent:b'),
      ]);
      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
      const counts = await sql<{ active: number; total: number }[]>`
        SELECT
          (SELECT count(*)::integer FROM opencommerce_mandates WHERE merchant_id = 'demo-hotel' AND status = 'active') AS active,
          (SELECT count(*)::integer FROM opencommerce_mandates WHERE merchant_id = 'demo-hotel') AS total
      `;
      assert.deepEqual(counts[0], { active: 1, total: 1 });
    });
  });

  it('successfully reissues a Mandate after expiry in one transaction', async () => {
    await withSigningKey(async () => {
      const session = await createPersistedSession('create:mandate:reissue', 'session:mandate:reissue', 'quote:mandate:reissue');
      const first = await runCoreTransaction(sql, 'demo-hotel', 'issue:mandate:reissue:old', ({ service }) =>
        service.issueMandate({
          merchantId: 'demo-hotel',
          sessionId: session.session.session_id,
          mandateId: 'mandate:reissue:old',
          ttlSeconds: 1,
          operationKey: 'issue:mandate:reissue:old',
          now: Date.parse('2026-08-04T11:01:00.000Z'),
        }));
      const second = await runCoreTransaction(sql, 'demo-hotel', 'issue:mandate:reissue:new', ({ service }) =>
        service.issueMandate({
          merchantId: 'demo-hotel',
          sessionId: session.session.session_id,
          mandateId: 'mandate:reissue:new',
          ttlSeconds: 300,
          operationKey: 'issue:mandate:reissue:new',
          now: Date.parse('2026-08-04T11:01:02.000Z'),
        }));
      assert.equal(second.mandate.status, 'active');
      assert.equal((await new PostgresMandateRepository(sql).getMandate('demo-hotel', first.mandate.body.mandate_id))?.status, 'expired');
      const counts = await sql<{ active: number; expired_events: number }[]>`
        SELECT
          (SELECT count(*)::integer FROM opencommerce_mandates WHERE merchant_id = 'demo-hotel' AND status = 'active') AS active,
          (SELECT count(*)::integer FROM opencommerce_events WHERE merchant_id = 'demo-hotel' AND type = 'mandate_expired') AS expired_events
      `;
      assert.deepEqual(counts[0], { active: 1, expired_events: 1 });
    });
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
      await sql`TRUNCATE opencommerce_merchant_assets, opencommerce_merchant_profiles, opencommerce_operations, opencommerce_events, opencommerce_executions, opencommerce_mandates, opencommerce_sessions, opencommerce_quotes, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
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

    const run = (merchantId: string) => runDurableCoreTransaction<{ readonly merchantId: string }>(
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
