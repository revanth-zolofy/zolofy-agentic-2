/**
 * Business Profile persistence, and the gate that makes a buyer surface
 * public.
 *
 * The properties under test are the ones a merchant would be harmed by if
 * they silently regressed:
 *
 *   - a profile survives the browser that wrote it (it is a server row,
 *     not local state);
 *   - publishing commerce does NOT, on its own, expose a buyer-facing
 *     experience, and enabling a buyer experience does not conjure
 *     commerce to sell;
 *   - a profile save changes no Contract and no contract hash;
 *   - the public Vibe endpoints enforce the same gate the page does, so
 *     "disabled" is a real state and not a hidden link.
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { GET as getProfileRoute, PUT as saveProfileRoute } from '../../api/opencommerce/core/merchants/[merchantId]/profile/route';
import { GET as vibeViewRoute } from '../../api/opencommerce/vibe/[merchantId]/route';
import type { MerchantLabDraftDocument } from '../_lib/draft-schema';
import {
  getOrCreateMerchantLabWorkspace,
  getOrCreateMerchantProfile,
  publishMerchantLabDraft,
  readMerchantProfile,
  readPublicVibeExperience,
  readPublishedCoreContract,
  saveMerchantLabDraft,
  saveMerchantProfile,
} from './application';
import { createOpenCommerceDatabase } from './database';
import { applyOpenCommerceMigrations } from './migrations';
import { requireTestDatabaseUrl } from './test-database';

const databaseUrl = requireTestDatabaseUrl();
const adminPassword = process.env.OC_CORE_ADMIN_PASSWORD;
if (!adminPassword) throw new Error('OC_CORE_ADMIN_PASSWORD is required');
const sql = createOpenCommerceDatabase(databaseUrl, { max: 6 });

const MERCHANT = 'profile-merchant';

/** Deliberately not a hotel and not a resort: the mechanism is generic, so
 *  the fixture is a service business with a per-unit rate. */
function baseDocument(): MerchantLabDraftDocument {
  return {
    contract_id: `oc:${MERCHANT}:main`,
    currency: 'USD',
    offerings: {
      types: [{
        key: 'plans', label: 'Plans', label_singular: 'Plan',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'seat_rate', label: 'Seat rate', type: 'money', required: true },
        ],
        list_columns: ['name', 'seat_rate'],
      }],
      items: [{ id: 'plan_team', type: 'plans', active: true, values: { name: 'Team', seat_rate: '18.00' } }],
    },
    inputs: [{ key: 'seats', label: 'Seats', type: 'integer', required: true, min: 1, max: 500 }],
    pricing: [{ id: 'price:seats', offering_type: 'plans', base_field: 'seat_rate', quantity_inputs: ['seats'] }],
    rules: [{ id: 'rule:plan:required', type: 'require_offering', offering_type: 'plans' }],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    metadata: {},
  };
}

async function publishCommerce(metadata: Record<string, string> = {}): Promise<void> {
  const workspace = await getOrCreateMerchantLabWorkspace(MERCHANT);
  const saved = await saveMerchantLabDraft({
    merchantId: MERCHANT,
    draftId: workspace.draft.draft_id,
    expectedRevision: workspace.draft.revision,
    document: { ...baseDocument(), metadata },
  });
  await publishMerchantLabDraft({
    merchantId: MERCHANT,
    draftId: saved.draft_id,
    expectedRevision: saved.revision,
    operationKey: `profile-test:publish:${Date.now().toString(36)}`,
  });
}

function profileRequest(body: unknown) {
  return new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/profile`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${adminPassword}`,
      'content-type': 'application/json',
      'idempotency-key': `profile:save:${Math.random()}`,
    },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ merchantId: MERCHANT }) };

before(async () => {
  await applyOpenCommerceMigrations(sql);
});

beforeEach(async () => {
  await sql`TRUNCATE opencommerce_merchant_assets, opencommerce_merchant_profiles, opencommerce_operations, opencommerce_events, opencommerce_executions, opencommerce_mandates, opencommerce_sessions, opencommerce_quotes, opencommerce_merchant_lab_drafts, opencommerce_contracts, opencommerce_merchants RESTART IDENTITY CASCADE`;
});

after(async () => {
  await sql.end({ timeout: 5 });
});

describe('Business Profile persistence', () => {
  it('starts empty and disabled for a merchant that has never had one', async () => {
    const profile = await getOrCreateMerchantProfile(MERCHANT);
    assert.equal(profile.document.display_name, undefined);
    assert.equal(profile.document.primary_vertical, undefined);
    assert.deepEqual(profile.document.capability_packs, []);
    assert.equal(profile.document.vibe_enabled, false);
    assert.deepEqual(profile.document.offering_media, {});
  });

  it('survives a completely fresh read, which is what "across browsers" means', async () => {
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: { display_name: 'Northbeam', location: 'Lisbon', vibe_enabled: true, offering_media: {} },
    });
    const reloaded = await readMerchantProfile(MERCHANT);
    assert.equal(reloaded?.document.display_name, 'Northbeam');
    assert.equal(reloaded?.document.location, 'Lisbon');
    assert.equal(reloaded?.document.vibe_enabled, true);
  });

  it('persists a primary vertical and allows additional capability packs later', async () => {
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: {
        primary_vertical: 'food',
        capability_packs: ['food.menu'],
        vibe_enabled: false,
        offering_media: {},
      },
    });
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: {
        primary_vertical: 'food',
        capability_packs: ['food.menu', 'food.reservations', 'shopping.returns'],
        vibe_enabled: false,
        offering_media: {},
      },
    });

    const reloaded = await readMerchantProfile(MERCHANT);
    assert.equal(reloaded?.document.primary_vertical, 'food');
    assert.deepEqual(
      reloaded?.document.capability_packs,
      ['food.menu', 'food.reservations', 'shopping.returns'],
    );
  });

  it('normalises on the way in, so what is stored is what will render', async () => {
    const saved = await saveMerchantProfile({
      merchantId: MERCHANT,
      document: {
        display_name: '  Northbeam  ',
        logo_image_url: 'javascript:alert(1)',
        accent_color: 'not-a-colour',
        vibe_enabled: 'yes',
        offering_media: { plan_team: { image_url: 'https://cdn.example.com/team.jpg' } },
      },
    });
    assert.equal(saved.document.display_name, 'Northbeam');
    assert.equal(saved.document.logo_image_url, undefined);
    assert.equal(saved.document.accent_color, undefined);
    assert.equal(saved.document.vibe_enabled, false, 'only an explicit boolean true enables Vibe Shopping');
    assert.equal(saved.document.offering_media.plan_team?.image_url, 'https://cdn.example.com/team.jpg');
  });

  it('is bootstrapped once from a published contract\'s presentation metadata', async () => {
    /* A merchant whose contract carries a name from an earlier build or a
     * website import, with no profile row yet. Note the contract row is
     * never edited in place: a database trigger correctly forbids it, so
     * the metadata gets there the only way it ever legitimately could --
     * by being published. */
    await publishCommerce({ merchant_name: 'Northbeam', location: 'Lisbon' });
    await sql`DELETE FROM opencommerce_merchant_profiles WHERE merchant_id = ${MERCHANT}`;
    const profile = await getOrCreateMerchantProfile(MERCHANT);
    assert.equal(profile.document.display_name, 'Northbeam');
    assert.equal(profile.document.location, 'Lisbon');
    assert.equal(profile.document.vibe_enabled, false, 'bootstrapping never turns a buyer surface on');
  });

  it('does not touch the published contract or its hash', async () => {
    await publishCommerce();
    const before = await readPublishedCoreContract(MERCHANT);
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: {
        display_name: 'Northbeam',
        primary_vertical: 'shopping',
        capability_packs: ['shopping.catalog', 'lodging.experiences'],
        cover_image_url: 'https://cdn.example.com/cover.jpg',
        vibe_enabled: true,
        offering_media: { plan_team: { image_url: 'https://cdn.example.com/team.jpg' } },
      },
    });
    const after = await readPublishedCoreContract(MERCHANT);
    assert.equal(after?.version, before?.version);
    assert.equal(after?.contract_hash, before?.contract_hash);
    assert.equal(JSON.stringify(after).includes('shopping.catalog'), false);
    assert.equal(
      JSON.stringify(after).includes('cdn.example.com'), false,
      'no profile content may appear in a published contract',
    );
  });
});

describe('What makes a Vibe Shopping surface public', () => {
  it('is not public with published commerce alone', async () => {
    await publishCommerce();
    assert.equal(await readPublicVibeExperience(MERCHANT), null);
  });

  it('is not public with the toggle alone', async () => {
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: { vibe_enabled: true, offering_media: {} },
    });
    assert.equal(await readPublicVibeExperience(MERCHANT), null);
  });

  it('is public once commerce is published AND Vibe Shopping is enabled', async () => {
    await publishCommerce();
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: { display_name: 'Northbeam', vibe_enabled: true, offering_media: {} },
    });
    const experience = await readPublicVibeExperience(MERCHANT);
    assert.notEqual(experience, null);
    assert.equal(experience?.profile.display_name, 'Northbeam');
    assert.equal(experience?.contract.merchant_id, MERCHANT);
  });

  it('goes dark again the moment the merchant disables it', async () => {
    await publishCommerce();
    await saveMerchantProfile({ merchantId: MERCHANT, document: { vibe_enabled: true, offering_media: {} } });
    assert.notEqual(await readPublicVibeExperience(MERCHANT), null);
    await saveMerchantProfile({ merchantId: MERCHANT, document: { vibe_enabled: false, offering_media: {} } });
    assert.equal(await readPublicVibeExperience(MERCHANT), null);
  });

  it('reading the public surface never creates a profile row', async () => {
    await publishCommerce();
    await sql`DELETE FROM opencommerce_merchant_profiles WHERE merchant_id = ${MERCHANT}`;
    assert.equal(await readPublicVibeExperience(MERCHANT), null);
    const rows = await sql`SELECT 1 FROM opencommerce_merchant_profiles WHERE merchant_id = ${MERCHANT}`;
    assert.equal(rows.length, 0, 'an anonymous read must not write');
  });
});

describe('The public Vibe endpoint enforces the same gate as the page', () => {
  it('404s a merchant whose Vibe Shopping is disabled, even with commerce published', async () => {
    await publishCommerce();
    const response = await vibeViewRoute(
      new Request(`http://test/api/opencommerce/vibe/${MERCHANT}`), params,
    );
    assert.equal(response.status, 404);
    const body = await response.json() as { error: { code: string } };
    assert.equal(body.error.code, 'VIBE_NOT_AVAILABLE');
  });

  it('serves the merchant\'s own identity and imagery once enabled', async () => {
    await publishCommerce();
    await saveMerchantProfile({
      merchantId: MERCHANT,
      document: {
        display_name: 'Northbeam',
        location: 'Lisbon',
        description: 'Deployment tooling.',
        cover_image_url: 'https://cdn.example.com/cover.jpg',
        vibe_enabled: true,
        offering_media: {},
      },
    });
    const response = await vibeViewRoute(
      new Request(`http://test/api/opencommerce/vibe/${MERCHANT}`), params,
    );
    assert.equal(response.status, 200);
    const body = await response.json() as { view: Record<string, unknown> };
    assert.equal(body.view.merchant_name, 'Northbeam');
    assert.equal(body.view.location, 'Lisbon');
    assert.equal(body.view.description, 'Deployment tooling.');
    assert.equal(body.view.cover_image, 'https://cdn.example.com/cover.jpg');
  });
});

describe('The profile HTTP surface is merchant-control, not public', () => {
  it('refuses an unauthenticated read', async () => {
    const response = await getProfileRoute(
      new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/profile`), params,
    );
    assert.equal(response.status, 401);
  });

  it('refuses an unauthenticated write', async () => {
    const response = await saveProfileRoute(
      new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/profile`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'x' },
        body: JSON.stringify({ document: { vibe_enabled: true } }),
      }),
      params,
    );
    assert.equal(response.status, 401);
  });

  it('round-trips through the authorized route', async () => {
    const saved = await saveProfileRoute(
      profileRequest({ document: { display_name: 'Northbeam', vibe_enabled: true } }),
      params,
    );
    assert.equal(saved.status, 200);
    const read = await getProfileRoute(
      new Request(`http://test/api/opencommerce/core/merchants/${MERCHANT}/profile`, {
        headers: { authorization: `Bearer ${adminPassword}` },
      }),
      params,
    );
    const body = await read.json() as { document: { display_name?: string; vibe_enabled: boolean } };
    assert.equal(body.document.display_name, 'Northbeam');
    assert.equal(body.document.vibe_enabled, true);
  });
});
