/**
 * The Vibe Shopping AI boundary.
 *
 * These tests exist because the boundary is a security property, not a
 * styling choice: if money leaks into the model's projection, or if an
 * unvalidated candidate reaches commercial state, the product law ("the
 * agent can sell, it cannot invent commerce") is broken silently.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { validateCandidates, vibeContractView } from './vibe-contract-view';
import { normalizeDashes, sanitizeReply, stripInventedAmounts } from '../_server/vibe-conversation';
import { compileDraftDocument } from './draft-compiler';
import type { MerchantLabDraftDocument } from './draft-schema';
import type { CommerceContractV0 } from '../../../packages/opencommerce-core/src/index';

const MERCHANT = 'vibe-test';

function document(): MerchantLabDraftDocument {
  return {
    contract_id: `oc:${MERCHANT}:main`,
    currency: 'USD',
    offerings: {
      types: [
        {
          key: 'villas', label: 'Villas', label_singular: 'Villa',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'villa_key', label: 'Villa key', type: 'text', required: true },
            { key: 'nightly_rate', label: 'Nightly rate', type: 'money', required: true },
            { key: 'summary', label: 'Summary', type: 'textarea' },
          ],
          list_columns: ['name', 'nightly_rate'],
        },
        {
          key: 'spa', label: 'Spa', label_singular: 'Spa treatment',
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
          id: 'villa_beach', type: 'villas', active: true,
          values: {
            name: 'Beach Villa', villa_key: 'beach_villa',
            nightly_rate: '950.00', summary: 'Direct beach access.',
          },
        },
        {
          id: 'villa_water', type: 'villas', active: true,
          values: {
            name: 'Water Villa', villa_key: 'water_villa',
            nightly_rate: '1450.00', summary: 'Over the lagoon.',
          },
        },
        {
          id: 'addon_spa', type: 'spa', active: true,
          values: { name: 'Overwater spa treatment', price: '260.00', summary: 'Sixty minutes.' },
        },
      ],
    },
    inputs: [
      { key: 'nights', label: 'Nights', type: 'integer', required: true, min: 1, max: 21, prompt: 'How many nights?' },
      {
        key: 'villa_type', label: 'Villa', type: 'select', required: true,
        options: ['beach_villa', 'water_villa'], prompt: 'Which villa?',
      },
      { key: 'spa', label: 'Spa', type: 'boolean', required: false, default: false, prompt: 'Add spa?' },
    ],
    pricing: [
      { id: 'price:villa', offering_type: 'villas', base_field: 'nightly_rate', quantity_inputs: ['nights'], selection: 'sole_match' },
      { id: 'price:spa', offering_type: 'spa', base_field: 'price', selection: 'sole_match' },
    ],
    rules: [
      { id: 'rule:villa:required', type: 'require_offering', offering_type: 'villas' },
      { id: 'rule:villa:chosen', type: 'filter_offerings', offering_type: 'villas', field: 'villa_key', op: 'eq', input: 'villa_type' },
      { id: 'rule:spa:enabled', type: 'enable_when', offering_type: 'spa', input: 'spa' },
    ],
    policies: [{ id: 'p:1', category: 'booking', title: 'Children', body: 'Under 2 stay free.' }],
    tax_treatment: { mode: 'not_specified' },
    metadata: { merchant_name: 'Test Reef', location: 'Nowhere' },
  };
}

async function contract(): Promise<CommerceContractV0> {
  return compileDraftDocument(document(), {
    merchantId: MERCHANT, version: 1,
    createdAt: '2026-08-04T09:00:00.000Z', updatedAt: '2026-08-04T09:00:00.000Z',
  });
}

describe('What the conversation model is allowed to see', () => {
  it('contains no money anywhere in the projection', async () => {
    const view = vibeContractView(await contract());
    const serialized = JSON.stringify(view);
    // The literal rates, and any minor-unit form of them.
    for (const forbidden of ['950', '1450', '260', 'amount_minor', 'nightly_rate', 'currency']) {
      assert.equal(
        serialized.includes(forbidden), false,
        `The model projection must not contain "${forbidden}" — it leaks price to the model.`,
      );
    }
  });

  it('labels select options from the merchant\'s own offerings, with no vertical knowledge', async () => {
    const view = vibeContractView(await contract());
    const villa = view.inputs.find((input) => input.key === 'villa_type');
    assert.deepEqual(
      villa?.options?.map((option) => [option.value, option.label]),
      [['beach_villa', 'Beach Villa'], ['water_villa', 'Water Villa']],
    );
    assert.equal(villa?.options?.[1]?.description, 'Over the lagoon.');
  });

  it('describes what a boolean input switches on, from the gated offering type', async () => {
    const view = vibeContractView(await contract());
    const spa = view.inputs.find((input) => input.key === 'spa');
    assert.equal(spa?.enables?.label, 'Overwater spa treatment');
    assert.equal(spa?.enables?.description, 'Sixty minutes.');
  });

  it('carries merchant policies verbatim so the model quotes rather than paraphrases', async () => {
    const view = vibeContractView(await contract());
    assert.deepEqual(view.policies, [{ title: 'Children', body: 'Under 2 stay free.' }]);
  });
});

describe('Validating what the model proposes', () => {
  it('accepts values the merchant actually declared', async () => {
    const outcome = validateCandidates(await contract(), {
      nights: 5, villa_type: 'water_villa', spa: true,
    });
    assert.deepEqual(outcome.accepted, { nights: 5, villa_type: 'water_villa', spa: true });
    assert.deepEqual(outcome.rejected, []);
  });

  it('rejects an option the merchant does not sell', async () => {
    const outcome = validateCandidates(await contract(), { villa_type: 'presidential_suite' });
    assert.equal(outcome.accepted.villa_type, undefined);
    assert.equal(outcome.rejected[0]?.key, 'villa_type');
  });

  it('rejects an input the merchant never declared', async () => {
    const outcome = validateCandidates(await contract(), { free_upgrade: true, discount: 50 });
    assert.deepEqual(outcome.accepted, {});
    assert.deepEqual(outcome.rejected.map((entry) => entry.key).sort(), ['discount', 'free_upgrade']);
  });

  it('enforces the merchant\'s declared bounds', async () => {
    const contractV0 = await contract();
    assert.equal(validateCandidates(contractV0, { nights: 40 }).accepted.nights, undefined);
    assert.equal(validateCandidates(contractV0, { nights: 0 }).accepted.nights, undefined);
    assert.equal(validateCandidates(contractV0, { nights: 5 }).accepted.nights, 5);
  });

  it('refuses wrong types rather than coercing them', async () => {
    const contractV0 = await contract();
    // "5" is not 5: a model that returns a string for an integer has a bug,
    // and silently coercing it would hide that from everyone.
    assert.equal(validateCandidates(contractV0, { nights: '5' }).accepted.nights, undefined);
    assert.equal(validateCandidates(contractV0, { spa: 'yes' }).accepted.spa, undefined);
  });

  it('cannot be used to inject a price, because no money key is accepted', async () => {
    const outcome = validateCandidates(await contract(), {
      total: 1, nightly_rate: 1, amount_minor: 1, price: 1, discount_percent: 100,
    });
    assert.deepEqual(outcome.accepted, {});
    assert.equal(outcome.rejected.length, 5);
  });

  it('treats a cleared value as "not stated", not as a claim', async () => {
    const outcome = validateCandidates(await contract(), { nights: null, villa_type: '' });
    assert.deepEqual(outcome.accepted, {});
    assert.deepEqual(outcome.rejected, []);
  });
});

describe('The model can never surface an invented amount', () => {
  it('strips currency figures the model had no way to know', () => {
    assert.equal(
      stripInventedAmounts('That comes to $8,420.00 for your stay.'),
      'That comes to [price shown in the canvas] for your stay.',
    );
    assert.equal(
      stripInventedAmounts('Roughly 1450 USD per night, plus €99.'),
      'Roughly [price shown in the canvas] per night, plus [price shown in the canvas].',
    );
  });

  it('leaves the quantities a buyer actually needs alone', () => {
    const reply = 'Got it — 5 nights for 2 adults and 1 child in the Water Villa.';
    assert.equal(stripInventedAmounts(reply), reply);
  });
});

describe('Recovered browser state is treated as untrusted input', () => {
  it('re-validates recovered requirements exactly like a model proposal', async () => {
    const contractV0 = await contract();
    // What a tampered or stale sessionStorage blob might contain.
    const outcome = validateCandidates(contractV0, {
      nights: 5,
      villa_type: 'presidential_suite',   // no longer / never offered
      total: 1,                            // not an input at all
      spa: 'true',                         // wrong type
    });
    assert.deepEqual(outcome.accepted, { nights: 5 });
    assert.deepEqual(
      outcome.rejected.map((entry) => entry.key).sort(),
      ['spa', 'total', 'villa_type'],
    );
  });

  it('drops an option the merchant has since removed, rather than pricing it', async () => {
    // Simulates a republish: the recovered value was legal before, is not now.
    const contractV0 = await contract();
    const outcome = validateCandidates(contractV0, { villa_type: 'water_villa' });
    assert.equal(outcome.accepted.villa_type, 'water_villa');

    const narrowed: CommerceContractV0 = {
      ...contractV0,
      inputs: contractV0.inputs.map((input) =>
        input.key === 'villa_type' ? { ...input, options: ['beach_villa'] } : input),
    };
    const after = validateCandidates(narrowed, { villa_type: 'water_villa' });
    assert.equal(after.accepted.villa_type, undefined);
    assert.equal(after.rejected[0]?.key, 'villa_type');
  });
});

describe('Model prose is normalised before a buyer reads it', () => {
  it('removes the em-dash, the clearest signature of machine-written text', () => {
    assert.equal(
      normalizeDashes('Got it, I have updated your selection — with onboarding included.'),
      'Got it, I have updated your selection, with onboarding included.',
    );
    assert.equal(normalizeDashes('a full-board plan'), 'a full-board plan');
    assert.equal(/[—–]/.test(normalizeDashes('Water Villa — 5 nights – 2 adults')), false);
  });

  it('applies both the money guard and the dash guard together', () => {
    const out = sanitizeReply('That is $8,970.00 total — a great choice.');
    assert.equal(out.includes('$8,970.00'), false);
    assert.equal(/[—–]/.test(out), false);
  });
});
