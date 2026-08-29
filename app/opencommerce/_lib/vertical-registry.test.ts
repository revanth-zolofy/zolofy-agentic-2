import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  VERTICAL_DEFINITIONS,
  capabilityPackDefinition,
  defaultCapabilityPacks,
  normalizeCapabilityPacks,
  verticalDefinition,
  type VerticalDefinition,
} from './vertical-registry';

describe('Vertical registry', () => {
  it('defines the initial Lodging, Food and Shopping onboarding choices', () => {
    assert.deepEqual(
      VERTICAL_DEFINITIONS.map((definition) => [definition.id, definition.label]),
      [['lodging', 'Lodging'], ['food', 'Food'], ['shopping', 'Shopping']],
    );
    for (const definition of VERTICAL_DEFINITIONS) {
      assert.equal(verticalDefinition(definition.id), definition);
      assert.ok(definition.capability_packs.length > 0);
      assert.ok(defaultCapabilityPacks(definition.id).length > 0);
    }
  });

  it('uses globally unique open string identifiers for capability packs', () => {
    const packs = VERTICAL_DEFINITIONS.flatMap((definition) => definition.capability_packs);
    assert.equal(new Set(packs.map((pack) => pack.id)).size, packs.length);
    for (const pack of packs) assert.equal(capabilityPackDefinition(pack.id), pack);
  });

  it('canonicalizes enabled packs without coupling them to the primary vertical', () => {
    assert.deepEqual(
      normalizeCapabilityPacks([
        'shopping.returns',
        'lodging.stays',
        'shopping.returns',
        'unknown.pack',
        42,
      ]),
      ['lodging.stays', 'shopping.returns'],
    );
  });

  it('is extensible without a closed vertical enum', () => {
    const externalDefinition: VerticalDefinition = {
      id: 'future-vertical',
      label: 'Future vertical',
      description: 'Application metadata can add a definition without changing Core.',
      onboarding: { merchant_noun: 'business', example: 'Future configuration' },
      capability_packs: [],
    };
    assert.equal(externalDefinition.id, 'future-vertical');
  });
});
