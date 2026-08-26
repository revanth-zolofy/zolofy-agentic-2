/**
 * Renaming an offering field key.
 *
 * The regression this guards: the Merchant Lab key input renames a field
 * on every keystroke, and the rename used to move the DECLARATION only.
 * Every authored value stayed filed under the previous key, where nothing
 * declared it any more -- so the draft compiled to `UNKNOWN_FIELD` and
 * stayed that way, with Test Resolution and Publish both blocked and no
 * control in the editor able to clear it.
 *
 * A field key is a reference. These tests pin down every place that
 * references one, and prove a rename moves all of them together.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  offeringTypeReferences,
  removeOfferingType,
  renameOfferingField,
  type OfferingTypeReference,
} from './draft-edits';
import { offeringValuePointer } from './draft-provenance';
import { compileDraftDocument } from './draft-compiler';
import type { MerchantLabDraftDocument } from './draft-schema';
import { resolve } from '../../../packages/opencommerce-core/src/index';

const MERCHANT = 'rename-test';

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
            { key: 'N', label: 'Base rate', type: 'money', required: true },
            { key: 'max_guests', label: 'Max guests', type: 'number', required: true },
          ],
          list_columns: ['name', 'N'],
        },
        {
          /* A second type using the SAME field key, to prove a rename is
           * scoped to the type it was made on. */
          key: 'transfers', label: 'Transfers', label_singular: 'Transfer',
          fields: [{ key: 'N', label: 'Price', type: 'money', required: true }],
          list_columns: ['N'],
        },
      ],
      items: [
        { id: 'off_water', type: 'villas', active: true, values: { name: 'Water Villa', N: '1450', max_guests: 3 } },
        { id: 'off_beach', type: 'villas', active: true, values: { name: 'Beach Villa', N: '950', max_guests: 2 } },
        { id: 'off_boat', type: 'transfers', active: true, values: { N: '320' } },
      ],
    },
    inputs: [
      { key: 'nights', label: 'Nights', type: 'integer', required: true, min: 1, max: 14 },
      { key: 'guests', label: 'Guests', type: 'integer', required: true, min: 1, max: 6 },
    ],
    pricing: [
      {
        id: 'price_night', offering_type: 'villas', base_field: 'N',
        quantity_inputs: ['nights'], selection: 'sole_match', unit_note: '/ night',
      },
      { id: 'price_boat', offering_type: 'transfers', base_field: 'N', selection: 'sole_match' },
    ],
    rules: [
      { id: 'rule_req', type: 'require_offering', offering_type: 'villas' },
      { id: 'rule_capacity', type: 'filter_offerings', offering_type: 'villas', field: 'max_guests', op: 'gte', input: 'guests' },
    ],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    metadata: {},
    provenance: {
      [offeringValuePointer('off_water', 'N')]: { source: 'website_import', status: 'extracted' },
      [offeringValuePointer('off_beach', 'name')]: { source: 'website_import', status: 'merchant_confirmed' },
    },
  };
}

function renamed(): MerchantLabDraftDocument {
  const outcome = renameOfferingField(document(), 'villas', 'N', 'base_rate');
  assert.equal(outcome.ok, true);
  return (outcome as { ok: true; document: MerchantLabDraftDocument }).document;
}

describe('Renaming an offering field key moves every reference', () => {
  it('moves the authored values, leaving nothing under the old key', () => {
    const items = renamed().offerings.items.filter((item) => item.type === 'villas');
    for (const item of items) {
      assert.equal(Object.prototype.hasOwnProperty.call(item.values, 'N'), false,
        'no value may be left stranded under the previous key');
    }
    assert.equal(items.find((i) => i.id === 'off_water')?.values.base_rate, '1450');
    assert.equal(items.find((i) => i.id === 'off_beach')?.values.base_rate, '950');
  });

  it('preserves the order of a value inside its item', () => {
    const item = renamed().offerings.items.find((i) => i.id === 'off_water');
    assert.deepEqual(Object.keys(item!.values), ['name', 'base_rate', 'max_guests'],
      'a rename must not reshuffle the fields the merchant is looking at');
  });

  it('moves the declaration and the list columns', () => {
    const type = renamed().offerings.types.find((t) => t.key === 'villas');
    assert.deepEqual(type?.fields.map((f) => f.key), ['name', 'base_rate', 'max_guests']);
    assert.deepEqual(type?.list_columns, ['name', 'base_rate']);
  });

  it('moves the pricing base_field', () => {
    assert.equal(renamed().pricing.find((r) => r.id === 'price_night')?.base_field, 'base_rate');
  });

  it('moves the field a filter rule compares', () => {
    /* Renaming the field a constraint compares, rather than the one a price
     * multiplies -- the other half of the reference surface. */
    const outcome = renameOfferingField(document(), 'villas', 'max_guests', 'capacity');
    assert.equal(outcome.ok, true);
    const doc = (outcome as { document: MerchantLabDraftDocument }).document;
    assert.equal(doc.rules.find((r) => r.id === 'rule_capacity')?.field, 'capacity');
    assert.equal(doc.offerings.items.find((i) => i.id === 'off_water')?.values.capacity, 3);
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        doc.offerings.items.find((i) => i.id === 'off_water')!.values, 'max_guests'), false);
  });

  it('moves authoring provenance, so an imported value cannot shed its review mark', () => {
    const doc = renamed();
    assert.equal(doc.provenance?.[offeringValuePointer('off_water', 'N')], undefined);
    assert.equal(doc.provenance?.[offeringValuePointer('off_water', 'base_rate')]?.status, 'extracted');
    // An untouched pointer is left exactly as it was.
    assert.equal(doc.provenance?.[offeringValuePointer('off_beach', 'name')]?.status, 'merchant_confirmed');
  });

  it('is scoped to the type it was made on', () => {
    const doc = renamed();
    const transfers = doc.offerings.types.find((t) => t.key === 'transfers');
    assert.deepEqual(transfers?.fields.map((f) => f.key), ['N'], 'another type keeps its own field');
    assert.deepEqual(transfers?.list_columns, ['N']);
    assert.equal(doc.offerings.items.find((i) => i.id === 'off_boat')?.values.N, '320');
    assert.equal(doc.pricing.find((r) => r.id === 'price_boat')?.base_field, 'N');
  });
});

describe('A rename that could destroy data is refused, not forced', () => {
  it('refuses a key another field on the same type already uses', () => {
    const outcome = renameOfferingField(document(), 'villas', 'N', 'max_guests');
    assert.equal(outcome.ok, false);
    assert.equal((outcome as { reason: string }).reason, 'duplicate');
  });

  it('refuses a blank key', () => {
    assert.equal(renameOfferingField(document(), 'villas', 'N', '   ').ok, false);
  });

  it('accepts a key another TYPE uses, because they are separate namespaces', () => {
    const outcome = renameOfferingField(document(), 'villas', 'max_guests', 'N2');
    assert.equal(outcome.ok, true);
  });

  it('is a no-op when the key does not change', () => {
    const before = document();
    const outcome = renameOfferingField(before, 'villas', 'N', 'N');
    assert.equal(outcome.ok, true);
    assert.deepEqual((outcome as { document: MerchantLabDraftDocument }).document, before);
  });
});

describe('The renamed draft still compiles and prices identically', () => {
  it('resolves to the same amount before and after the rename', async () => {
    /* The rename is presentation-free bookkeeping: it must not be able to
     * move a price. Same inputs, same total, different key. */
    const context = {
      merchantId: MERCHANT, version: 1,
      createdAt: '2026-08-24T09:00:00.000Z', updatedAt: '2026-08-24T09:00:00.000Z',
    };

    /* Confirm the imported value first: the publish-gate gate is not what
     * is under test here, and compilation of the ORIGINAL needs a document
     * whose only difference from the renamed one is the key. */
    const original = document();
    const before = await compileDraftDocument({ ...original, provenance: {} }, context);
    const after = await compileDraftDocument(
      { ...renamed(), provenance: {} },
      context,
    );

    /* guests: 3 leaves exactly ONE villa past the capacity filter, which is
     * what `sole_match` requires. At guests: 2 both villas survive and the
     * resolver correctly refuses to guess between them. */
    const inputs = { nights: 5, guests: 3 };
    const r1 = resolve(before, inputs);
    const r2 = resolve(after, inputs);
    assert.equal(r1.status, 'resolved');
    assert.equal(r2.status, 'resolved');
    assert.equal(
      r2.status === 'resolved' ? r2.result.total.amount_minor : -1,
      r1.status === 'resolved' ? r1.result.total.amount_minor : -2,
    );
  });

  it('a draft whose field was renamed the OLD way no longer compiles, which is why this matters', async () => {
    /* Reproduces exactly the shape that reached production: the declaration
     * renamed, the value stranded under the previous key. */
    const stranded = document();
    const broken: MerchantLabDraftDocument = {
      ...stranded,
      provenance: {},
      offerings: {
        ...stranded.offerings,
        types: stranded.offerings.types.map((type) => (type.key === 'villas'
          ? {
              ...type,
              fields: type.fields.map((f) => (f.key === 'N' ? { ...f, key: 'base_rate' } : f)),
              list_columns: ['name', 'base_rate'],
            }
          : type)),
      },
      pricing: stranded.pricing.map((r) => (r.id === 'price_night' ? { ...r, base_field: 'base_rate' } : r)),
      rules: stranded.rules,
    };
    await assert.rejects(
      () => compileDraftDocument(broken, {
        merchantId: MERCHANT, version: 1,
        createdAt: '2026-08-24T09:00:00.000Z', updatedAt: '2026-08-24T09:00:00.000Z',
      }),
      (error: unknown) => /UNKNOWN_FIELD/.test((error as Error).message),
    );
  });
});

/* ------------------------------------------------------------------ */
/*  Deleting an offering type.                                          */
/*                                                                     */
/*  The regression this guards: `removeType` checked only for ITEMS of  */
/*  the type, so a type still referenced by a pricing rule or a         */
/*  constraint could be deleted, leaving a dangling `offering_type`.    */
/*  That is how `rule_9cgzyf -> type_8zcq18` reached a live merchant    */
/*  draft and made it permanently uncompilable, blocking both Test      */
/*  Resolution and Publish with nothing in the editor able to clear it. */
/* ------------------------------------------------------------------ */

const BULLET = '•';

/** The fixture above, plus a type nothing points at. */
function withUnreferencedType(): MerchantLabDraftDocument {
  const base = document();
  return {
    ...base,
    offerings: {
      ...base.offerings,
      types: [
        ...base.offerings.types,
        {
          key: 'retired', label: 'Retired packages', label_singular: 'Package',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
          list_columns: ['name'],
        },
      ],
    },
  };
}

describe('A referenced offering type cannot be deleted', () => {
  it('refuses, and names every kind of reference that is in the way', () => {
    const outcome = removeOfferingType(document(), 'villas');
    assert.equal(outcome.ok, false);
    assert.equal((outcome as { reason: string }).reason, 'referenced');

    const references = (outcome as { references: readonly OfferingTypeReference[] }).references;
    assert.deepEqual(
      [...new Set(references.map((r) => r.kind))].sort(),
      ['offering', 'pricing', 'rule'],
    );
    // Both offerings, the pricing rule, and both rules.
    assert.deepEqual(
      references.map((r) => r.id).sort(),
      ['off_beach', 'off_water', 'price_night', 'rule_capacity', 'rule_req'],
    );
  });

  it('describes the blockers the way the merchant sees them, not by internal id', () => {
    const outcome = removeOfferingType(document(), 'villas');
    const message = (outcome as { message: string }).message;
    const lines = message.split('\n');
    assert.equal(lines[0], 'Villas cannot be deleted because it is used by:');
    assert.equal(lines.includes(`${BULLET} Pricing: N × nights`), true, message);
    assert.equal(lines.includes(`${BULLET} Rule: require_offering`), true, message);
    assert.equal(lines.includes(`${BULLET} Rule: filter_offerings (max_guests gte guests)`), true, message);
    assert.equal(lines.includes(`${BULLET} Offering: Water Villa`), true, message);
    assert.equal(lines[lines.length - 1], 'Remove or repoint these references first.');
  });

  it('blocks on a pricing rule alone, with no offerings of the type left', () => {
    const base = document();
    const noItems: MerchantLabDraftDocument = {
      ...base,
      offerings: { ...base.offerings, items: base.offerings.items.filter((i) => i.type !== 'villas') },
      rules: [],
    };
    const outcome = removeOfferingType(noItems, 'villas');
    assert.equal(outcome.ok, false, 'the old guard checked items only and would have allowed this');
    assert.deepEqual(
      (outcome as { references: readonly OfferingTypeReference[] }).references.map((r) => r.id),
      ['price_night'],
    );
  });

  it('blocks on a constraint alone, with no offerings and no pricing left', () => {
    const base = document();
    const ruleOnly: MerchantLabDraftDocument = {
      ...base,
      offerings: { ...base.offerings, items: base.offerings.items.filter((i) => i.type !== 'villas') },
      pricing: base.pricing.filter((r) => r.offering_type !== 'villas'),
    };
    const outcome = removeOfferingType(ruleOnly, 'villas');
    assert.equal(outcome.ok, false);
    assert.deepEqual(
      (outcome as { references: readonly OfferingTypeReference[] }).references.map((r) => r.id),
      ['rule_req', 'rule_capacity'],
    );
  });

  it('blocks on another type linking to it, which an items-only guard would miss', () => {
    const base = withUnreferencedType();
    const linked: MerchantLabDraftDocument = {
      ...base,
      offerings: {
        ...base.offerings,
        items: base.offerings.items.filter((i) => i.type !== 'transfers'),
        types: base.offerings.types.map((type) => (type.key === 'retired'
          ? { ...type, relation: { field_key: 'transfer_id', target_type: 'transfers' } }
          : type)),
      },
      pricing: base.pricing.filter((r) => r.offering_type !== 'transfers'),
    };
    const outcome = removeOfferingType(linked, 'transfers');
    assert.equal(outcome.ok, false);
    assert.deepEqual(
      (outcome as { references: readonly OfferingTypeReference[] }).references.map((r) => r.kind),
      ['relation'],
    );
  });
});

describe('A blocked deletion changes nothing at all', () => {
  it('returns no document, so there is nothing a caller could accidentally apply', () => {
    const outcome = removeOfferingType(document(), 'villas');
    assert.equal('document' in outcome, false);
  });

  it('leaves the draft byte-identical, including the pricing and rules it refused to touch', () => {
    const before = document();
    const snapshot = JSON.stringify(before);
    const outcome = removeOfferingType(before, 'villas');
    assert.equal(outcome.ok, false);
    assert.equal(JSON.stringify(before), snapshot, 'the input document must not be mutated');
    // The commercial logic that blocked the delete is still all there.
    assert.equal(before.pricing.filter((r) => r.offering_type === 'villas').length, 1);
    assert.equal(before.rules.filter((r) => r.offering_type === 'villas').length, 2);
    assert.equal(before.offerings.types.some((t) => t.key === 'villas'), true);
  });

  it('never cascade-deletes commercial logic', () => {
    /* The alternative design -- delete the type and everything pointing at
     * it -- would silently destroy a price and a constraint the merchant
     * never asked to lose. Pinned so nobody adds it later as a convenience. */
    const outcome = removeOfferingType(document(), 'villas');
    assert.equal(outcome.ok, false);
    assert.equal((outcome as { reason: string }).reason, 'referenced');
  });
});

describe('An unreferenced offering type can be deleted', () => {
  it('reports no references for a type nothing points at', () => {
    assert.deepEqual(offeringTypeReferences(withUnreferencedType(), 'retired'), []);
  });

  it('removes exactly that declaration and nothing else', () => {
    const before = withUnreferencedType();
    const outcome = removeOfferingType(before, 'retired');
    assert.equal(outcome.ok, true);
    const after = (outcome as { document: MerchantLabDraftDocument }).document;

    assert.deepEqual(after.offerings.types.map((t) => t.key), ['villas', 'transfers']);
    assert.deepEqual(after.offerings.items, before.offerings.items);
    assert.deepEqual(after.pricing, before.pricing);
    assert.deepEqual(after.rules, before.rules);
    assert.deepEqual(after.inputs, before.inputs);
    assert.deepEqual(after.provenance, before.provenance);
  });

  it('becomes deletable once the merchant clears the last reference themselves', () => {
    /* The full journey the refusal asks for: remove or repoint the
     * blockers, then delete. */
    const base = document();
    const cleared: MerchantLabDraftDocument = {
      ...base,
      offerings: { ...base.offerings, items: base.offerings.items.filter((i) => i.type !== 'transfers') },
      pricing: base.pricing.filter((r) => r.offering_type !== 'transfers'),
    };
    assert.equal(removeOfferingType(base, 'transfers').ok, false);
    assert.equal(removeOfferingType(cleared, 'transfers').ok, true);
  });

  it('refuses a type that does not exist, rather than silently succeeding', () => {
    const outcome = removeOfferingType(document(), 'no_such_type');
    assert.equal(outcome.ok, false);
    assert.equal((outcome as { reason: string }).reason, 'unknown_type');
  });
});

describe('The draft left behind by a permitted deletion still compiles', () => {
  it('compiles and resolves to the same amount as before the deletion', async () => {
    const context = {
      merchantId: MERCHANT, version: 1,
      createdAt: '2026-08-24T09:00:00.000Z', updatedAt: '2026-08-24T09:00:00.000Z',
    };
    const before = { ...withUnreferencedType(), provenance: {} };
    const outcome = removeOfferingType(before, 'retired');
    assert.equal(outcome.ok, true);
    const after = (outcome as { document: MerchantLabDraftDocument }).document;

    const inputs = { nights: 5, guests: 3 };
    const r1 = resolve(await compileDraftDocument(before, context), inputs);
    const r2 = resolve(await compileDraftDocument(after, context), inputs);
    assert.equal(r1.status, 'resolved');
    assert.equal(r2.status, 'resolved', 'deleting an inert declaration cannot break resolution');
    assert.equal(
      r2.status === 'resolved' ? r2.result.total.amount_minor : -1,
      r1.status === 'resolved' ? r1.result.total.amount_minor : -2,
      'and it cannot move a price',
    );
  });

  it('the draft the OLD guard would have produced does not compile', async () => {
    /* Exactly the shape found in the live aaliareef draft: the type gone,
     * a rule still pointing at it. */
    const base = document();
    const stranded: MerchantLabDraftDocument = {
      ...base,
      provenance: {},
      offerings: {
        types: base.offerings.types.filter((t) => t.key !== 'transfers'),
        items: base.offerings.items.filter((i) => i.type !== 'transfers'),
      },
      pricing: base.pricing.filter((r) => r.offering_type !== 'transfers'),
      rules: [...base.rules, { id: 'rule_dangling', type: 'require_offering', offering_type: 'transfers' }],
    };
    await assert.rejects(
      () => compileDraftDocument(stranded, {
        merchantId: MERCHANT, version: 1,
        createdAt: '2026-08-24T09:00:00.000Z', updatedAt: '2026-08-24T09:00:00.000Z',
      }),
      (error: unknown) => /UNKNOWN_REFERENCE/.test((error as Error).message),
    );
    // And the new guard is exactly what prevents reaching that state.
    assert.equal(removeOfferingType(base, 'transfers').ok, false);
  });
});
