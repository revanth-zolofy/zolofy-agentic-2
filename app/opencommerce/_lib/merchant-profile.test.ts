/**
 * The presentation / commerce boundary.
 *
 * Two properties are being defended here, and both are architectural
 * rather than cosmetic:
 *
 *   1. presentation NEVER reaches the Commerce Contract. A photo, a
 *      display name or a brand colour must not enter the hashed
 *      commercial preimage, must not appear anywhere in a published
 *      contract, and must therefore never require a publication authority
 *      review or move a resolved price.
 *
 *   2. the buyer surface has no content of its own. Everything it shows
 *      about a merchant comes from that merchant's own records; a merchant
 *      who has filled in nothing gets their own slug and nothing else,
 *      never a placeholder business and never another merchant's branding.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  bootstrapMerchantProfile,
  emptyMerchantProfile,
  normalizeMediaUrl,
  parseMerchantProfile,
  sameMerchantProfile,
  type MerchantProfileDocument,
} from './merchant-profile';
import { vibeContractView } from './vibe-contract-view';
import { compileDraftDocument } from './draft-compiler';
import type { MerchantLabDraftDocument } from './draft-schema';
import {
  commercialContent,
  computeContractHash,
} from '../../../packages/opencommerce-core/src/index';

const MERCHANT = 'profile-test';

/** A deliberately non-travel merchant: the mechanism must be identical for
 *  a villa, a car, a SaaS plan or a service package, so the fixture sells
 *  none of the things the previous demo did. */
function document(): MerchantLabDraftDocument {
  return {
    contract_id: `oc:${MERCHANT}:main`,
    currency: 'USD',
    offerings: {
      types: [
        {
          key: 'plans', label: 'Plans', label_singular: 'Plan',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'plan_key', label: 'Plan key', type: 'text', required: true },
            { key: 'seat_rate', label: 'Seat rate', type: 'money', required: true },
            { key: 'summary', label: 'Summary', type: 'textarea' },
          ],
          list_columns: ['name', 'seat_rate'],
        },
        {
          key: 'onboarding', label: 'Onboarding', label_singular: 'Onboarding',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'price', label: 'Price', type: 'money', required: true },
            { key: 'summary', label: 'Summary', type: 'textarea' },
          ],
          list_columns: ['name', 'price'],
        },
      ],
      items: [
        {
          id: 'plan_team', type: 'plans', active: true,
          values: {
            name: 'Team', plan_key: 'team', seat_rate: '18.00',
            summary: 'For a single working team.',
          },
        },
        {
          id: 'plan_scale', type: 'plans', active: true,
          values: {
            name: 'Scale', plan_key: 'scale', seat_rate: '44.00',
            summary: 'Multi-team, with audit history.',
          },
        },
        {
          id: 'onboarding_guided', type: 'onboarding', active: true,
          values: { name: 'Guided onboarding', price: '2500.00', summary: 'Two weeks, with a named engineer.' },
        },
      ],
    },
    inputs: [
      { key: 'seats', label: 'Seats', type: 'integer', required: true, min: 1, max: 500 },
      {
        key: 'plan', label: 'Plan', type: 'select', required: true,
        options: ['team', 'scale'],
      },
      { key: 'onboarding', label: 'Onboarding', type: 'boolean', required: false, default: false },
    ],
    pricing: [
      {
        id: 'price:seats', offering_type: 'plans', base_field: 'seat_rate',
        quantity_inputs: ['seats'], selection: 'sole_match',
      },
      { id: 'price:onboarding', offering_type: 'onboarding', base_field: 'price', selection: 'sole_match' },
    ],
    rules: [
      { id: 'rule:plan:required', type: 'require_offering', offering_type: 'plans' },
      {
        id: 'rule:plan:chosen', type: 'filter_offerings', offering_type: 'plans',
        field: 'plan_key', op: 'eq', input: 'plan',
      },
      { id: 'rule:onboarding', type: 'enable_when', offering_type: 'onboarding', input: 'onboarding' },
    ],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    metadata: {},
  };
}

function compile(doc: MerchantLabDraftDocument = document()) {
  return compileDraftDocument(doc, {
    merchantId: MERCHANT, version: 1,
    createdAt: '2026-08-23T09:00:00.000Z', updatedAt: '2026-08-23T09:00:00.000Z',
  });
}

const PHOTO = 'https://cdn.example.com/team.jpg';
const PHOTO_ALT = 'https://cdn.example.com/team-2.jpg';

function profile(overrides: Partial<MerchantProfileDocument> = {}): MerchantProfileDocument {
  return parseMerchantProfile({
    display_name: 'Northbeam',
    description: 'Deployment tooling for regulated teams.',
    location: 'Lisbon, Portugal',
    website_url: 'https://northbeam.example',
    logo_image_url: 'https://cdn.example.com/logo.svg',
    cover_image_url: 'https://cdn.example.com/cover.jpg',
    accent_color: '#6D28D9',
    primary_vertical: 'shopping',
    capability_packs: ['shopping.catalog'],
    vibe_enabled: true,
    offering_media: { plan_team: { image_url: PHOTO } },
    ...overrides,
  });
}

describe('A profile only ever holds what it can safely render', () => {
  it('keeps only registered authoring metadata', () => {
    const parsed = parseMerchantProfile({
      primary_vertical: 'food',
      capability_packs: ['food.menu', 'shopping.returns', 'unknown.pack', 'food.menu'],
    });
    assert.equal(parsed.primary_vertical, 'food');
    assert.deepEqual(parsed.capability_packs, ['food.menu', 'shopping.returns']);
    assert.equal(parseMerchantProfile({ primary_vertical: 'unknown' }).primary_vertical, undefined);
  });

  it('refuses every scheme except http, https and a same-origin path', () => {
    assert.equal(normalizeMediaUrl('javascript:alert(1)'), undefined);
    assert.equal(normalizeMediaUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), undefined);
    assert.equal(normalizeMediaUrl('//cdn.example.com/x.png'), undefined);
    assert.equal(normalizeMediaUrl('/brand/logo.png'), '/brand/logo.png');
    assert.equal(normalizeMediaUrl('https://cdn.example.com/x.png'), 'https://cdn.example.com/x.png');
  });

  it('drops a rejected image rather than the whole save', () => {
    const parsed = parseMerchantProfile({
      display_name: 'Northbeam',
      logo_image_url: 'javascript:alert(1)',
      vibe_enabled: true,
    });
    assert.equal(parsed.display_name, 'Northbeam');
    assert.equal(parsed.logo_image_url, undefined);
    assert.equal(parsed.vibe_enabled, true);
  });

  it('treats anything other than an explicit true as Vibe Shopping disabled', () => {
    for (const value of [undefined, null, 'true', 1, 'yes', false]) {
      assert.equal(parseMerchantProfile({ vibe_enabled: value }).vibe_enabled, false);
    }
    assert.equal(parseMerchantProfile({ vibe_enabled: true }).vibe_enabled, true);
  });

  it('keeps only well-formed accent colours', () => {
    assert.equal(parseMerchantProfile({ accent_color: '#6D28D9' }).accent_color, '#6d28d9');
    assert.equal(parseMerchantProfile({ accent_color: 'purple' }).accent_color, undefined);
    assert.equal(parseMerchantProfile({ accent_color: '#12345' }).accent_color, undefined);
  });

  it('stores offering media only for entries that still have an image', () => {
    const parsed = parseMerchantProfile({
      offering_media: {
        plan_team: { image_url: PHOTO },
        plan_scale: { image_url: '   ' },
        onboarding_guided: {},
      },
    });
    assert.deepEqual(Object.keys(parsed.offering_media), ['plan_team']);
  });
});

describe('Bootstrapping a profile from what a merchant already had', () => {
  it('carries a published contract\'s presentation metadata across once', () => {
    const bootstrapped = bootstrapMerchantProfile({
      merchant_name: 'Northbeam',
      location: 'Lisbon, Portugal',
      tagline: 'Deployment tooling.',
    });
    assert.equal(bootstrapped.display_name, 'Northbeam');
    assert.equal(bootstrapped.location, 'Lisbon, Portugal');
    assert.equal(bootstrapped.description, 'Deployment tooling.');
  });

  it('never infers that Vibe Shopping should be on', () => {
    assert.equal(bootstrapMerchantProfile({ merchant_name: 'Northbeam' }).vibe_enabled, false);
    assert.equal(bootstrapMerchantProfile(undefined).vibe_enabled, false);
  });
});

describe('Presentation and onboarding metadata cannot reach the Commerce Contract', () => {
  it('leaves no trace of profile content anywhere in a compiled contract', async () => {
    const contract = await compile();
    const serialized = JSON.stringify(contract);
    for (const value of [
      PHOTO,
      'cdn.example.com',
      'Northbeam',
      '#6d28d9',
      'vibe_enabled',
      'primary_vertical',
      'capability_packs',
      'shopping.catalog',
    ]) {
      assert.equal(
        serialized.includes(value), false,
        `A compiled contract must not contain "${value}" -- presentation is not commerce.`,
      );
    }
    // And the same is true of the hashed projection specifically.
    assert.equal(
      Object.keys(commercialContent(contract)).includes('metadata'), false,
      'metadata must stay outside the commercial preimage',
    );
  });

  it('does not move the contract hash when the profile changes', async () => {
    const contract = await compile();
    const before = await computeContractHash(contract);

    /* The profile is not an input to compilation at all, which is the
     * strongest possible form of this guarantee: there is no code path by
     * which an image could reach a hash. Rendering with a completely
     * different profile leaves the contract byte-identical. */
    vibeContractView(contract, profile());
    vibeContractView(contract, profile({
      primary_vertical: 'lodging',
      capability_packs: ['lodging.stays', 'food.reservations'],
    }));
    vibeContractView(contract, emptyMerchantProfile());

    assert.equal(await computeContractHash(contract), before);
  });
});

describe('The buyer view is composed from one merchant, from two records', () => {
  it('takes every presentation field from the profile', async () => {
    const view = vibeContractView(await compile(), profile());
    assert.equal(view.merchant_name, 'Northbeam');
    assert.equal(view.location, 'Lisbon, Portugal');
    assert.equal(view.description, 'Deployment tooling for regulated teams.');
    assert.equal(view.website_url, 'https://northbeam.example');
    assert.equal(view.logo_image, 'https://cdn.example.com/logo.svg');
    assert.equal(view.cover_image, 'https://cdn.example.com/cover.jpg');
    assert.equal(view.accent_color, '#6d28d9');
  });

  it('falls back to the merchant\'s own slug, never to another business', async () => {
    const view = vibeContractView(await compile(), emptyMerchantProfile());
    assert.equal(view.merchant_name, MERCHANT);
    assert.equal(view.location, undefined);
    assert.equal(view.description, undefined);
    assert.equal(view.logo_image, undefined);
    assert.equal(view.cover_image, undefined);
  });

  it('publishes media keyed by offering id, and points options at that key', async () => {
    const view = vibeContractView(await compile(), profile());
    assert.equal(view.offering_media.plan_team?.image_url, PHOTO);
    assert.equal(view.offering_media.plan_scale, undefined);

    /* The option carries the KEY, never the media itself. */
    const plan = view.inputs.find((input) => input.key === 'plan');
    assert.equal(plan?.options?.find((o) => o.value === 'team')?.offering_id, 'plan_team');
    assert.equal(plan?.options?.find((o) => o.value === 'scale')?.offering_id, 'plan_scale');
  });

  it('names the offering a boolean input switches on, without carrying its media', async () => {
    const view = vibeContractView(
      await compile(),
      profile({ offering_media: { onboarding_guided: { image_url: PHOTO } } }),
    );
    const onboarding = view.inputs.find((i) => i.key === 'onboarding');
    assert.equal(onboarding?.enables?.offering_id, 'onboarding_guided');
    assert.equal(view.offering_media.onboarding_guided?.image_url, PHOTO);
  });

  it('keeps every image URL out of the vocabulary the model is shown', async () => {
    /* THE POINT OF THE SPLIT. `systemPrompt` serialises `view.inputs` and
     * `view.policies` and nothing else, so media living outside both is
     * what makes "the model cannot choose an image" structural rather than
     * merely instructed -- exactly as the price-free projection does for
     * money. */
    const view = vibeContractView(
      await compile(),
      profile({ offering_media: { plan_team: { image_url: PHOTO, gallery: [PHOTO_ALT] } } }),
    );
    const modelSees = JSON.stringify({ inputs: view.inputs, policies: view.policies });
    assert.equal(modelSees.includes(PHOTO), false, 'no primary image may reach the model');
    assert.equal(modelSees.includes(PHOTO_ALT), false, 'no gallery image may reach the model');
    assert.equal(modelSees.includes('cdn.example.com'), false);
    // ...while the surface still has everything it needs to render them.
    assert.equal(view.offering_media.plan_team?.image_url, PHOTO);
    assert.deepEqual(view.offering_media.plan_team?.gallery, [PHOTO_ALT]);
  });

  it('withholds media for an offering the published contract no longer sells', async () => {
    const base = document();
    const deactivated = {
      ...base,
      offerings: {
        ...base.offerings,
        items: base.offerings.items.map((item) =>
          (item.id === 'plan_team' ? { ...item, active: false } : item)),
      },
    };
    const view = vibeContractView(await compile(deactivated), profile());
    assert.equal(
      view.offering_media.plan_team, undefined,
      'a deactivated offering must not publish its asset URL',
    );
  });

  it('keeps an image on its own offering after a rename, a reprice and a reorder', async () => {
    /* The association is by stable offering id, so everything a merchant
     * routinely does to an offering leaves its picture where it belongs. */
    const edited = document();
    const items = [...edited.offerings.items].reverse().map((item) => (
      item.id === 'plan_team'
        ? { ...item, values: { ...item.values, name: 'Squad', seat_rate: '21.00' } }
        : item
    ));
    const view = vibeContractView(
      await compile({ ...edited, offerings: { ...edited.offerings, items } }),
      profile(),
    );
    const plan = view.inputs.find((input) => input.key === 'plan');
    const team = plan?.options?.find((option) => option.value === 'team');
    assert.equal(team?.label, 'Squad', 'the option should follow the rename');
    assert.equal(team?.offering_id, 'plan_team', 'the option still points at its own offering');
    assert.equal(
      view.offering_media.plan_team?.image_url, PHOTO,
      'the image should have followed the offering, not the position',
    );
    assert.equal(view.offering_media.plan_scale, undefined);
  });

  it('still shows no money, now that a second source feeds the view', async () => {
    const view = vibeContractView(await compile(), profile());
    const serialized = JSON.stringify(view);
    for (const forbidden of ['18.00', '1800', '4400', '2500', 'amount_minor', 'seat_rate']) {
      assert.equal(
        serialized.includes(forbidden), false,
        `The buyer/model projection must not contain "${forbidden}".`,
      );
    }
  });
});

describe('Dirty-state comparison', () => {
  it('ignores key order and sees real changes', () => {
    assert.equal(sameMerchantProfile(profile(), profile()), true);
    assert.equal(
      sameMerchantProfile(profile(), profile({ vibe_enabled: false })),
      false,
    );
    assert.equal(
      sameMerchantProfile(profile(), profile({ offering_media: {} })),
      false,
    );
  });
});
