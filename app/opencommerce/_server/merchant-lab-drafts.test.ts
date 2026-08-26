import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { GET as getDraftRoute, PUT as saveDraftRoute } from '../../api/opencommerce/core/merchants/[merchantId]/draft/route';
import { POST as testResolveRoute } from '../../api/opencommerce/core/merchants/[merchantId]/draft/test-resolve/route';
import { POST as publishDraftRoute } from '../../api/opencommerce/core/merchants/[merchantId]/draft/publish/route';
import { ContractValidationError } from '../../../packages/opencommerce-core/src/index';
import { compileDraftDocument } from '../_lib/draft-compiler';
import { bootstrapDraftDocumentFromPublished, emptyDraftDocument } from '../_lib/draft-schema';
import { isDraftDirty, summarizeDraftChanges } from '../_lib/draft-diff';
import type { DraftValueStatus, MerchantLabDraftDocument } from '../_lib/draft-schema';
import {
  confirmValue,
  countUnreviewedImports,
  hasImportedStructure,
  offeringValuePointer,
  provenanceAt,
  publicationReadiness,
  reviewImportedStructure,
  structureReviewRequired,
  summarizeImportedStructure,
  unconfirmedCommercialValues,
} from '../_lib/draft-provenance';
import {
  getOrCreateMerchantLabWorkspace,
  publishMerchantLabDraft,
  readPublishedCoreContract,
  saveMerchantLabDraft,
  testResolveMerchantLabDraft,
} from './application';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import { PostgresContractRepository } from './postgres-repositories';
import { requireTestDatabaseUrl } from './test-database';

const databaseUrl = requireTestDatabaseUrl();
const adminPassword = process.env.OC_CORE_ADMIN_PASSWORD;
if (!adminPassword) throw new Error('OC_CORE_ADMIN_PASSWORD is required');
const sql = createOpenCommerceDatabase(databaseUrl, { max: 6 });

const MERCHANT = 'lab-hotel';

/** A minimal, valid document: one offering type/item, one integer input,
 *  one pricing rule that prices it, one rule requiring it. */
function baseDocument(overrides: Partial<MerchantLabDraftDocument> = {}): MerchantLabDraftDocument {
  return {
    contract_id: `oc:${MERCHANT}:main`,
    currency: 'USD',
    offerings: {
      types: [{
        key: 'rooms', label: 'Rooms', label_singular: 'Room',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'base_rate', label: 'Base rate', type: 'money', required: true },
        ],
        list_columns: ['name', 'base_rate'],
      }],
      items: [{ id: 'room_garden', type: 'rooms', active: true, values: { name: 'Garden room', base_rate: '182.50' } }],
    },
    inputs: [{ key: 'nights', label: 'Nights', type: 'integer', required: true, min: 1, max: 30, prompt: 'How many nights?' }],
    pricing: [{ id: 'price:main:room', offering_type: 'rooms', base_field: 'base_rate', quantity_inputs: ['nights'] }],
    rules: [{ id: 'rule:main:room:required', type: 'require_offering', offering_type: 'rooms' }],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    metadata: {},
    ...overrides,
  };
}

function draftRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${adminPassword}`, 'content-type': 'application/json', 'idempotency-key': 'test:save:1', ...headers },
    body: JSON.stringify(body),
  });
}

before(async () => {
  await applyOpenCommerceMigrations(sql);
});

beforeEach(async () => {
  await sql`TRUNCATE opencommerce_merchant_assets, opencommerce_merchant_profiles, opencommerce_operations, opencommerce_events, opencommerce_executions, opencommerce_mandates, opencommerce_sessions, opencommerce_quotes, opencommerce_merchant_lab_drafts, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
});

after(async () => {
  await sql.end({ timeout: 5 });
});

/* ── persistence ──────────────────────────────────────────────────── */

describe('Merchant Lab draft persistence', () => {
  it('creates a draft for a merchant with nothing published yet', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.equal(workspace.published, null);
    assert.equal(workspace.draft.status, 'open');
    assert.equal(workspace.draft.base_version, null);
    assert.equal(workspace.draft.revision, 1);
    assert.equal(workspace.draft.contract_id, `oc:${MERCHANT}:main`);
  });

  it('reuses the same open draft rather than creating a second one', async () => {
    const first = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const second = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.equal(second.draft.draft_id, first.draft.draft_id);
  });

  it('save survives a fresh read (a new process, or a different browser)', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const edited = baseDocument();
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: edited,
    });
    assert.equal(saved.revision, workspace.draft.revision + 1);

    // Simulate "reload": a completely fresh read with no client-side state at all.
    const reloaded = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.equal(reloaded.draft.draft_id, workspace.draft.draft_id);
    assert.deepEqual(reloaded.draft.document, edited);
  });

  it('optimistic concurrency: a stale revision is rejected, not silently overwritten', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const v1 = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision,
      document: baseDocument({ metadata: { note: 'from tab A' } }),
    });
    // Tab B still believes the ORIGINAL revision is current.
    await assert.rejects(
      () => saveMerchantLabDraft({
        merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision,
        document: baseDocument({ metadata: { note: 'from tab B' } }),
      }),
      (error: unknown) => (error as { code?: string }).code === 'DRAFT_REVISION_CONFLICT',
    );
    // Tab A's write is what actually stuck.
    const current = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.equal(current.draft.document.metadata.note, 'from tab A');
    assert.equal(current.draft.revision, v1.revision);
  });

  it('a draft that has been published can no longer be saved', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument(),
    });
    await publishMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: saved.revision, operationKey: 'test:pub:closed',
    });
    await assert.rejects(
      () => saveMerchantLabDraft({
        merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: saved.revision, document: baseDocument(),
      }),
      (error: unknown) => (error as { code?: string }).code === 'DRAFT_REVISION_CONFLICT',
    );
  });
});

/* ── bootstrap from a published contract ─────────────────────────── */

describe('Bootstrapping a draft from a published contract', () => {
  it('is lossless: recompiling an untouched bootstrap reproduces the same commercial hash', async () => {
    const initial = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: initial.draft.draft_id, expectedRevision: initial.draft.revision, document: baseDocument(),
    });
    const v1 = await publishMerchantLabDraft({
      merchantId: MERCHANT, draftId: initial.draft.draft_id, expectedRevision: saved.revision, operationKey: 'test:pub:v1',
    });
    const published = await readPublishedCoreContract(MERCHANT);
    assert.ok(published !== null);

    const bootstrapped = bootstrapDraftDocumentFromPublished(published);
    const recompiled = await compileDraftDocument(bootstrapped, {
      merchantId: MERCHANT, version: published.version, createdAt: published.created_at, updatedAt: published.updated_at ?? published.created_at,
    });
    assert.equal(recompiled.contract_hash, v1.contract_hash);
  });

  it('never guesses a field: an empty starting document has no offerings, inputs or pricing', () => {
    const empty = emptyDraftDocument(`oc:${MERCHANT}:main`, 'USD');
    assert.deepEqual(empty.offerings.types, []);
    assert.deepEqual(empty.offerings.items, []);
    assert.deepEqual(empty.inputs, []);
    assert.deepEqual(empty.pricing, []);
  });
});

/* ── projection / compilation ────────────────────────────────────── */

describe('Draft -> CommerceContractV0 compilation', () => {
  it('compiles a valid document into a hashed, validated draft contract', async () => {
    const contract = await compileDraftDocument(baseDocument(), {
      merchantId: MERCHANT, version: 1, createdAt: '2026-08-05T00:00:00.000Z', updatedAt: '2026-08-05T00:00:00.000Z',
    });
    assert.equal(contract.status, 'draft');
    assert.match(contract.contract_hash, /^sha256:[0-9a-f]{64}$/);
    const baseRate = contract.offerings.items[0]?.values.base_rate;
    assert.equal((baseRate as { amount_minor?: number } | undefined)?.amount_minor, 18250);
    assert.deepEqual(contract.trust, []);
  });

  it('is stable: compiling the same document twice yields the same hash', async () => {
    const a = await compileDraftDocument(baseDocument(), { merchantId: MERCHANT, version: 1, createdAt: '2026-08-05T00:00:00.000Z', updatedAt: '2026-08-05T00:00:00.000Z' });
    const b = await compileDraftDocument(baseDocument(), { merchantId: MERCHANT, version: 1, createdAt: '2026-08-05T00:00:00.000Z', updatedAt: '2026-08-05T00:00:00.000Z' });
    assert.equal(a.contract_hash, b.contract_hash);
  });

  it('rejects a pricing rule that references an unknown offering type', async () => {
    const invalid = baseDocument({ pricing: [{ id: 'price:bad', offering_type: 'nope', base_field: 'base_rate' }] });
    await assert.rejects(
      () => compileDraftDocument(invalid, { merchantId: MERCHANT, version: 1, createdAt: '2026-08-05T00:00:00.000Z', updatedAt: '2026-08-05T00:00:00.000Z' }),
      (error: unknown) => error instanceof ContractValidationError,
    );
  });

  it('rejects a malformed money value with a precise issue rather than silently coercing it', async () => {
    const invalid = baseDocument({
      offerings: {
        types: baseDocument().offerings.types,
        items: [{ id: 'room_garden', type: 'rooms', active: true, values: { name: 'Garden room', base_rate: 'not-a-number' } }],
      },
    });
    await assert.rejects(
      () => compileDraftDocument(invalid, { merchantId: MERCHANT, version: 1, createdAt: '2026-08-05T00:00:00.000Z', updatedAt: '2026-08-05T00:00:00.000Z' }),
      (error: unknown) => error instanceof ContractValidationError && (error as ContractValidationError).issues.length > 0,
    );
  });
});

/* ── cheap change awareness ───────────────────────────────────────── */

describe('Draft change awareness', () => {
  it('reports clean when nothing changed, dirty when something did', () => {
    const a = baseDocument();
    const b = baseDocument();
    assert.equal(isDraftDirty(a, b), false);
    const c = baseDocument({ inputs: [...a.inputs, { key: 'guests', label: 'Guests', type: 'integer' }] });
    assert.equal(isDraftDirty(a, c), true);
    const notes = summarizeDraftChanges(a, c);
    assert.ok(notes.some((n) => n.section === 'Variables' && n.note === '+ 1 added'));
  });
});

/* ── Test Resolution against the draft ───────────────────────────── */

describe('Test Resolution against a Merchant Lab draft', () => {
  it('resolves using the exact draft, deterministically, creating nothing', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument() });

    const first = await testResolveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, inputs: { nights: 3 } });
    const second = await testResolveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, inputs: { nights: 3 } });
    assert.equal(first.result.status, 'resolved');
    assert.deepEqual(first.result, second.result);
    if (first.result.status === 'resolved') {
      assert.equal(first.result.result.total.amount_minor, 54750);
    }

    // Nothing was persisted: no Quote, no Session, no Event rows exist yet.
    const [{ n: quotes }] = await sql`SELECT count(*)::int AS n FROM opencommerce_quotes WHERE merchant_id = ${MERCHANT}`;
    const [{ n: sessions }] = await sql`SELECT count(*)::int AS n FROM opencommerce_sessions WHERE merchant_id = ${MERCHANT}`;
    const [{ n: events }] = await sql`SELECT count(*)::int AS n FROM opencommerce_events WHERE merchant_id = ${MERCHANT}`;
    assert.equal(quotes, 0);
    assert.equal(sessions, 0);
    assert.equal(events, 0);
  });

  it('rejects an invalid input the same way publication-time resolution would', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument() });
    const outcome = await testResolveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, inputs: { nights: 0 } });
    assert.equal(outcome.result.status, 'unresolvable');
  });
});

/* ── publish semantics ────────────────────────────────────────────── */

describe('Publishing a Merchant Lab draft', () => {
  it('a valid draft publishes as the next version, and the previous version is unchanged', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved1 = await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument() });
    const v1 = await publishMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: saved1.revision, operationKey: 'test:pub:1' });
    assert.equal(v1.version, 1);

    const contracts = new PostgresContractRepository(sql);
    const v1Stored = await contracts.getExactContractVersion(MERCHANT, v1.contract_id, 1, v1.contract_hash);
    assert.ok(v1Stored !== null);

    // Next round: a fresh open draft, bootstrapped from v1, edited and published as v2.
    const next = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.notEqual(next.draft.draft_id, workspace.draft.draft_id);
    const edited = { ...next.draft.document, offerings: { types: next.draft.document.offerings.types, items: next.draft.document.offerings.items.map((item) => ({ ...item, values: { ...item.values, base_rate: '199.00' } })) } };
    const saved2 = await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: next.draft.draft_id, expectedRevision: next.draft.revision, document: edited });
    const v2 = await publishMerchantLabDraft({ merchantId: MERCHANT, draftId: next.draft.draft_id, expectedRevision: saved2.revision, operationKey: 'test:pub:2' });
    assert.equal(v2.version, 2);
    assert.notEqual(v2.contract_hash, v1.contract_hash);

    // v1 is untouched -- same hash, still readable at that exact version.
    const v1Again = await contracts.getExactContractVersion(MERCHANT, v1.contract_id, 1, v1.contract_hash);
    assert.equal(v1Again?.contract_hash, v1.contract_hash);
    assert.equal(v1Again?.status, 'archived');

    // v2 is what subsequent resolution now uses.
    const live = await readPublishedCoreContract(MERCHANT);
    assert.equal(live?.version, 2);
    assert.equal(live?.contract_hash, v2.contract_hash);
  });

  it('an invalid draft cannot publish, and whatever was live remains live', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved1 = await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument() });
    const v1 = await publishMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: saved1.revision, operationKey: 'test:pub:ok' });

    const next = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const broken = { ...next.draft.document, pricing: [{ id: 'price:bad', offering_type: 'not-a-real-type', base_field: 'base_rate' }] };
    const savedBroken = await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: next.draft.draft_id, expectedRevision: next.draft.revision, document: broken as never });

    await assert.rejects(
      () => publishMerchantLabDraft({ merchantId: MERCHANT, draftId: next.draft.draft_id, expectedRevision: savedBroken.revision, operationKey: 'test:pub:broken' }),
    );

    const live = await readPublishedCoreContract(MERCHANT);
    assert.equal(live?.version, 1);
    assert.equal(live?.contract_hash, v1.contract_hash);
    // The failed draft is still open -- publication never marked it consumed.
    const stillOpen = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.equal(stillOpen.draft.draft_id, next.draft.draft_id);
    assert.equal(stillOpen.draft.status, 'open');
  });

  it('publishing twice with the same operation key replays the same result rather than creating a second version', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved = await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument() });
    const first = await publishMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: saved.revision, operationKey: 'test:pub:replay' });
    const replay = await publishMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: saved.revision, operationKey: 'test:pub:replay' });
    assert.deepEqual(first, replay);
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM opencommerce_contracts WHERE merchant_id = ${MERCHANT}`;
    assert.equal(n, 1);
  });
});

/* ── tenancy / authorization boundary (route level) ──────────────── */

describe('Merchant Lab draft route boundary', () => {
  it('requires administrator authorization to read a draft', async () => {
    const request = new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft`);
    const response = await getDraftRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });
    assert.equal(response.status, 401);
  });

  it('requires administrator authorization to save a draft', async () => {
    const request = draftRequest({ draft_id: 'mld:whatever', expected_revision: 1, document: baseDocument() });
    request.headers.delete('authorization');
    const response = await saveDraftRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });
    assert.equal(response.status, 401);
  });

  it('requires administrator authorization to publish', async () => {
    const request = new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft/publish`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'x' }, body: JSON.stringify({ draft_id: 'mld:x', expected_revision: 1 }),
    });
    const response = await publishDraftRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });
    assert.equal(response.status, 401);
  });

  it('one merchant can never read or mutate another merchant\'s draft', async () => {
    const a = await getOrCreateMerchantLabWorkspace('lab-hotel-a');
    await getOrCreateMerchantLabWorkspace('lab-hotel-b');

    // merchant-b's route, asked for merchant-a's draft id, must not find it.
    const request = new Request(`http://test/api/opencommerce/core/merchants/lab-hotel-b/draft`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${adminPassword}`, 'content-type': 'application/json', 'idempotency-key': 'cross:1' },
      body: JSON.stringify({ draft_id: a.draft.draft_id, expected_revision: a.draft.revision, document: baseDocument() }),
    });
    const response = await saveDraftRoute(request, { params: Promise.resolve({ merchantId: 'lab-hotel-b' }) });
    assert.equal(response.status, 404);

    // merchant-a's own draft is completely unaffected.
    const stillA = await getOrCreateMerchantLabWorkspace('lab-hotel-a');
    assert.equal(stillA.draft.revision, a.draft.revision);
  });

  it('Test Resolution never requires an Idempotency-Key, because it writes nothing', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    await saveMerchantLabDraft({ merchantId: MERCHANT, draftId: workspace.draft.draft_id, expectedRevision: workspace.draft.revision, document: baseDocument() });
    const request = new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft/test-resolve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminPassword}`, 'content-type': 'application/json' },
      body: JSON.stringify({ draft_id: workspace.draft.draft_id, inputs: { nights: 2 } }),
    });
    const response = await testResolveRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });
    assert.equal(response.status, 200);
  });

  /* Regression: an invalid draft used to reach the caller as
   * `OPENCOMMERCE_SERVER_ERROR` / 500 "OpenCommerce persistence operation
   * failed closed", because `ContractValidationError` carries its detail in
   * `issues` and has no `code` property for the boundary to read. The draft
   * had already loaded successfully by then -- persistence was fine, and the
   * merchant was told to go looking at their database instead of at the two
   * fields they needed to fix. */
  it('reports an invalid draft as a caller fault with its issues, not as a server failure', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    /* Two faults an ordinary Merchant Lab session can produce: an offering
     * value left behind under a field key that no longer exists, and a rule
     * pointing at an offering type that no longer exists. */
    const invalid = baseDocument();
    const broken: MerchantLabDraftDocument = {
      ...invalid,
      offerings: {
        ...invalid.offerings,
        items: invalid.offerings.items.map((item) => ({
          ...item,
          values: { ...item.values, orphaned_by_rename: 'Garden room' },
        })),
      },
      rules: [{ id: 'rule:dangling', type: 'require_offering', offering_type: 'type_that_was_deleted' }],
    };
    await saveMerchantLabDraft({
      merchantId: MERCHANT,
      draftId: workspace.draft.draft_id,
      expectedRevision: workspace.draft.revision,
      document: broken,
    });

    const request = new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft/test-resolve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminPassword}`, 'content-type': 'application/json' },
      body: JSON.stringify({ draft_id: workspace.draft.draft_id, inputs: { nights: 2 } }),
    });
    const response = await testResolveRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });

    assert.equal(response.status, 422, 'an invalid draft is a caller fault, not a 500');
    const body = await response.json() as {
      error: { code: string; message: string; details?: { issues?: readonly { code: string; path: string }[] } };
    };
    assert.equal(body.error.code, 'CONTRACT_INVALID');
    assert.equal(
      /persistence/i.test(body.error.message), false,
      'the message must not blame persistence: the draft loaded fine',
    );

    /* The merchant has to be able to act on this, so both faults are named
     * with their exact paths -- not just the first one. */
    const issues = body.error.details?.issues ?? [];
    assert.equal(issues.length, 2);
    assert.deepEqual(
      issues.map((issue) => issue.code).sort(),
      ['UNKNOWN_FIELD', 'UNKNOWN_REFERENCE'],
    );
    assert.equal(
      issues.some((issue) => issue.path === '/offerings/items/0/values/orphaned_by_rename'), true,
    );
    assert.equal(issues.some((issue) => issue.path === '/rules/0/offering_type'), true);
  });

  it('still fails closed: an invalid draft publishes nothing', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const invalid = baseDocument();
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT,
      draftId: workspace.draft.draft_id,
      expectedRevision: workspace.draft.revision,
      document: {
        ...invalid,
        rules: [{ id: 'rule:dangling', type: 'require_offering', offering_type: 'type_that_was_deleted' }],
      },
    });
    const request = new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminPassword}`, 'content-type': 'application/json', 'idempotency-key': 'invalid:publish:1' },
      body: JSON.stringify({ draft_id: saved.draft_id, expected_revision: saved.revision }),
    });
    const response = await publishDraftRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });

    assert.equal(response.status, 422);
    assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'CONTRACT_INVALID');
    assert.equal(await readPublishedCoreContract(MERCHANT), null, 'nothing may be published');
    const after = await getOrCreateMerchantLabWorkspace(MERCHANT);
    assert.equal(after.draft.status, 'open', 'the draft stays open and editable');
  });
});

/* ── authoring provenance and the merchant-confirmation gate ─────────── */

describe('Authoring provenance', () => {
  /** A document whose imported price nobody has confirmed yet. */
  function importedDocument(status: DraftValueStatus = 'extracted'): MerchantLabDraftDocument {
    return baseDocument({
      metadata: { legacy_source: 'website_import' },
      provenance: {
        [offeringValuePointer('room_garden', 'base_rate')]: {
          source: 'website_import',
          status,
          source_url: 'https://example.test/rates',
          source_title: 'Rates',
          extracted_at: '2026-08-04T09:00:00.000Z',
        },
        [offeringValuePointer('room_garden', 'name')]: {
          source: 'website_import',
          status,
          source_url: 'https://example.test/rates',
        },
      },
    });
  }

  it('treats a value with no provenance entry as merchant-authored', () => {
    assert.deepEqual(unconfirmedCommercialValues(baseDocument()), []);
    assert.equal(countUnreviewedImports(baseDocument()), 0);
  });

  it('blocks only commercially authoritative imported values, not every imported one', () => {
    const unconfirmed = unconfirmedCommercialValues(importedDocument());
    // Both `base_rate` and `name` were imported; only the money one gates.
    assert.equal(countUnreviewedImports(importedDocument()), 2);
    assert.equal(unconfirmed.length, 1);
    assert.equal(unconfirmed[0]?.fieldKey, 'base_rate');
  });

  it('counts an explicit confirmation as merchant authority', () => {
    const confirmed = confirmValue(importedDocument(), offeringValuePointer('room_garden', 'base_rate'));
    assert.deepEqual(unconfirmedCommercialValues(confirmed), []);
    // The source reference survives confirmation — it records where the
    // value came from, which stays true after a person vouches for it.
    const entry = provenanceAt(confirmed, offeringValuePointer('room_garden', 'base_rate'));
    assert.equal(entry?.status, 'merchant_confirmed');
    assert.equal(entry?.source_url, 'https://example.test/rates');
    assert.equal(entry?.source, 'website_import');
  });

  it('keeps provenance keyed to the offering, not its position in the array', () => {
    const document = importedDocument();
    const reordered: MerchantLabDraftDocument = {
      ...document,
      offerings: {
        ...document.offerings,
        items: [
          { id: 'room_new', type: 'rooms', active: true, values: { name: 'Typed by hand', base_rate: '90.00' } },
          ...document.offerings.items,
        ],
      },
    };
    const unconfirmed = unconfirmedCommercialValues(reordered);
    // The merchant's own new offering must not inherit the imported one's
    // unreviewed status by sliding into index 0.
    assert.equal(unconfirmed.length, 1);
    assert.equal(unconfirmed[0]?.itemId, 'room_garden');
  });

  it('never leaks authoring provenance into the compiled contract', async () => {
    const compiled = await compileDraftDocument(importedDocument('merchant_confirmed'), {
      merchantId: MERCHANT, version: 1,
      createdAt: '2026-08-04T09:00:00.000Z', updatedAt: '2026-08-04T09:00:00.000Z',
    });
    assert.equal((compiled as unknown as Record<string, unknown>).provenance, undefined);
    assert.deepEqual(compiled.trust, []);
    assert.equal(JSON.stringify(compiled).includes('example.test'), false);
  });
});

describe('The publish gate for imported values', () => {
  async function openDraftWith(document: MerchantLabDraftDocument) {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id,
      expectedRevision: workspace.draft.revision, document,
    });
    return { draftId: workspace.draft.draft_id, revision: saved.revision };
  }

  function importedDocument(status: DraftValueStatus): MerchantLabDraftDocument {
    return baseDocument({
      provenance: {
        [offeringValuePointer('room_garden', 'base_rate')]: {
          source: 'website_import', status, source_url: 'https://example.test/rates',
        },
      },
    });
  }

  it('refuses to publish while an imported price is unconfirmed, and publishes nothing', async () => {
    const draft = await openDraftWith(importedDocument('extracted'));
    await assert.rejects(
      () => publishMerchantLabDraft({
        merchantId: MERCHANT, draftId: draft.draftId,
        expectedRevision: draft.revision, operationKey: 'test:gate:1',
      }),
      (error: unknown) => (error as { code?: string }).code === 'DRAFT_REVIEW_REQUIRED',
    );
    assert.equal(await readPublishedCoreContract(MERCHANT), null);
  });

  it('names the exact values that are blocking', async () => {
    const draft = await openDraftWith(importedDocument('extracted'));
    await assert.rejects(
      () => publishMerchantLabDraft({
        merchantId: MERCHANT, draftId: draft.draftId,
        expectedRevision: draft.revision, operationKey: 'test:gate:2',
      }),
      (error: unknown) => {
        const details = (error as { details?: { unconfirmed?: { field?: string }[] } }).details;
        return details?.unconfirmed?.length === 1 && details.unconfirmed[0]?.field === 'base_rate';
      },
    );
  });

  it('publishes once the merchant has confirmed', async () => {
    const draft = await openDraftWith(importedDocument('merchant_confirmed'));
    const published = await publishMerchantLabDraft({
      merchantId: MERCHANT, draftId: draft.draftId,
      expectedRevision: draft.revision, operationKey: 'test:gate:3',
    });
    assert.equal(published.version, 1);
    assert.equal(published.status, 'published');
  });

  it('is enforced by the route, not only by the editor', async () => {
    const draft = await openDraftWith(importedDocument('extracted'));
    const request = new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/draft/publish`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminPassword}`,
        'content-type': 'application/json',
        'idempotency-key': 'test:gate:route',
      },
      body: JSON.stringify({ draft_id: draft.draftId, expected_revision: draft.revision }),
    });
    const response = await publishDraftRoute(request, { params: Promise.resolve({ merchantId: MERCHANT }) });
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error.code, 'DRAFT_REVIEW_REQUIRED');
  });
});

/* ── draft-level review of the imported commerce structure ───────────── */

describe('Imported commerce structure review', () => {
  function structured(
    structure: DraftValueStatus | null,
    valueStatus: DraftValueStatus,
  ): MerchantLabDraftDocument {
    return baseDocument({
      ...(structure === null ? {} : { imported_structure: { source: 'website_import', status: structure } }),
      provenance: {
        [offeringValuePointer('room_garden', 'base_rate')]: {
          source: 'website_import', status: valueStatus, source_url: 'https://example.test/rates',
        },
      },
    });
  }

  it('a manually authored draft needs no import review at all', () => {
    const manual = baseDocument();
    assert.equal(hasImportedStructure(manual), false);
    assert.equal(structureReviewRequired(manual), false);
    assert.equal(publicationReadiness(manual).ready, true);
  });

  it('requires BOTH field confirmation and structure review', () => {
    // structure reviewed, value still extracted
    const valuePending = publicationReadiness(structured('merchant_confirmed', 'extracted'));
    assert.equal(valuePending.ready, false);
    assert.equal(valuePending.unconfirmedValues.length, 1);
    assert.equal(valuePending.structureReviewRequired, false);

    // value confirmed, structure still unreviewed
    const structurePending = publicationReadiness(structured('extracted', 'merchant_confirmed'));
    assert.equal(structurePending.ready, false);
    assert.deepEqual(structurePending.unconfirmedValues, []);
    assert.equal(structurePending.structureReviewRequired, true);

    // both done
    assert.equal(publicationReadiness(structured('merchant_confirmed', 'merchant_confirmed')).ready, true);
  });

  it('summarises exactly what the structure assertion covers', () => {
    const summary = summarizeImportedStructure(structured('extracted', 'extracted'));
    assert.equal(summary.variables, 1);
    assert.equal(summary.pricingRules, 1);
    assert.equal(summary.rules, 1);
    assert.equal(summary.policies, 0);
    assert.equal(summary.currency, 'USD');
  });

  it('marks the structure reviewed only on an explicit action, and records when', () => {
    const before = structured('extracted', 'merchant_confirmed');
    const after = reviewImportedStructure(before, '2026-08-23T10:00:00.000Z');
    assert.equal(after.imported_structure?.status, 'merchant_confirmed');
    assert.equal(after.imported_structure?.reviewed_at, '2026-08-23T10:00:00.000Z');
    // idempotent, and a no-op for a manual draft
    assert.equal(reviewImportedStructure(after, '2026-08-23T11:00:00.000Z'), after);
    const manual = baseDocument();
    assert.equal(reviewImportedStructure(manual, '2026-08-23T11:00:00.000Z'), manual);
  });

  it('blocks publication server-side until the structure is reviewed', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id,
      expectedRevision: workspace.draft.revision,
      document: structured('extracted', 'merchant_confirmed'),
    });
    await assert.rejects(
      () => publishMerchantLabDraft({
        merchantId: MERCHANT, draftId: workspace.draft.draft_id,
        expectedRevision: saved.revision, operationKey: 'test:structure:1',
      }),
      (error: unknown) => {
        const e = error as { code?: string; details?: { structure_review_required?: boolean } };
        return e.code === 'DRAFT_REVIEW_REQUIRED' && e.details?.structure_review_required === true;
      },
    );
    assert.equal(await readPublishedCoreContract(MERCHANT), null);
  });

  it('publishes once both the values and the structure are reviewed', async () => {
    const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
    const saved = await saveMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id,
      expectedRevision: workspace.draft.revision,
      document: structured('merchant_confirmed', 'merchant_confirmed'),
    });
    const published = await publishMerchantLabDraft({
      merchantId: MERCHANT, draftId: workspace.draft.draft_id,
      expectedRevision: saved.revision, operationKey: 'test:structure:2',
    });
    assert.equal(published.status, 'published');
  });

  it('leaves the contract hash byte-identical whatever the review metadata says', async () => {
    const options = {
      merchantId: MERCHANT, version: 1,
      createdAt: '2026-08-04T09:00:00.000Z', updatedAt: '2026-08-04T09:00:00.000Z',
    };
    // Same commerce, four different authoring-review states.
    const [plain, extracted, reviewed, valueConfirmed] = await Promise.all([
      compileDraftDocument(baseDocument(), options),
      compileDraftDocument(structured('extracted', 'extracted'), options),
      compileDraftDocument(structured('merchant_confirmed', 'merchant_confirmed'), options),
      compileDraftDocument(structured('extracted', 'merchant_confirmed'), options),
    ]);
    assert.equal(extracted.contract_hash, plain.contract_hash);
    assert.equal(reviewed.contract_hash, plain.contract_hash);
    assert.equal(valueConfirmed.contract_hash, plain.contract_hash);
    // and none of it appears in the contract at all
    for (const compiled of [extracted, reviewed, valueConfirmed]) {
      assert.equal((compiled as unknown as Record<string, unknown>).imported_structure, undefined);
      assert.equal((compiled as unknown as Record<string, unknown>).provenance, undefined);
      assert.deepEqual(compiled.trust, []);
    }
  });
});
