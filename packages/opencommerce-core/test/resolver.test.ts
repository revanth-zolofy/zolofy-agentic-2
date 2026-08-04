import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { resolve } from '../src/resolver/resolve.ts';
import { withContractHash } from '../src/hash/contract-hash.ts';
import { MAX_AMOUNT_MINOR, sumMoney } from '../src/money/index.ts';
import type { CommerceContractV0 } from '../src/contract/types.ts';
import type { ResolutionResult } from '../src/resolver/types.ts';
import { validateContract } from '../src/contract/validate.ts';
import { hashedLodgingContract, hashedServicesContract } from './fixtures/synthetic.ts';

async function variant(mutate: (c: CommerceContractV0) => unknown): Promise<CommerceContractV0> {
  const base = await hashedLodgingContract();
  const changed = mutate(structuredClone(base)) as CommerceContractV0;
  return (await withContractHash(changed)) as CommerceContractV0;
}

function expectResolved(result: ResolutionResult) {
  assert.equal(result.status, 'resolved', JSON.stringify(result, null, 2));
  if (result.status !== 'resolved') throw new Error('unreachable');
  return result.result;
}

describe('determinism', () => {
  it('produces an identical result for the same contract and inputs', async () => {
    const contract = await hashedLodgingContract();
    const first = resolve(contract, { nights: 3 });
    const second = resolve(contract, { nights: 3 });
    assert.deepEqual(first, second);
  });

  it('does not mutate the contract', async () => {
    const contract = await hashedLodgingContract();
    const before = JSON.stringify(contract);
    resolve(contract, { nights: 3, add_breakfast: true });
    assert.equal(JSON.stringify(contract), before);
  });

  it('carries the contract identity into the result', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 2 }));
    assert.equal(result.contract_hash, contract.contract_hash);
    assert.equal(result.contract_id, contract.contract_id);
    assert.equal(result.contract_version, contract.version);
    assert.equal(result.merchant_id, contract.merchant_id);
  });

  it('returns ttl_seconds from the contract and never a timestamp', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 1 }));
    assert.equal(result.ttl_seconds, contract.quote_ttl.seconds);
    assert.equal('created_at' in result, false);
    assert.equal('expires_at' in result, false);
  });
});

describe('inputs', () => {
  it('reports missing required inputs as structured definitions', async () => {
    const contract = await hashedLodgingContract();
    const result = resolve(contract, {});
    assert.equal(result.status, 'missing_inputs');
    if (result.status !== 'missing_inputs') return;
    assert.equal(result.missing.length, 1);
    assert.equal(result.missing[0]?.key, 'nights');
    assert.equal(result.missing[0]?.type, 'integer');
    assert.equal(result.missing[0]?.required, true);
  });

  it('applies declared defaults', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 1 }));
    assert.equal(result.inputs['guests'], 2);
    assert.equal(result.inputs['add_breakfast'], false);
  });

  it('rejects a non-integer where an integer is declared', async () => {
    const contract = await hashedLodgingContract();
    const result = resolve(contract, { nights: 2.5 });
    assert.equal(result.status, 'unresolvable');
    if (result.status !== 'unresolvable') return;
    assert.equal(result.reasons[0]?.code, 'invalid_input_value');
  });

  it('does not coerce a string into an integer', async () => {
    const contract = await hashedLodgingContract();
    const result = resolve(contract, { nights: '3' });
    assert.equal(result.status, 'unresolvable');
  });

  it('enforces declared minimum and maximum', async () => {
    const contract = await hashedLodgingContract();
    assert.equal(resolve(contract, { nights: 0 }).status, 'unresolvable');
    assert.equal(resolve(contract, { nights: 99 }).status, 'unresolvable');
  });

  it('rejects an option outside a select input', async () => {
    const contract = await variant((c) => ({
      ...c,
      inputs: [...c.inputs, { key: 'board', label: 'Board', type: 'select', options: ['room_only', 'half'] }],
    }));
    const result = resolve(contract, { nights: 1, board: 'full' });
    assert.equal(result.status, 'unresolvable');
  });
});

describe('pricing', () => {
  it('multiplies by integer quantity inputs', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 3 }));
    // cheapest room 7000 minor units x 3 nights
    assert.equal(result.total.amount_minor, 21_000);
    assert.equal(result.currency, 'USD');
  });

  it('applies a conditional rational factor exactly', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 3, add_breakfast: true }));
    // 7000 x 3 x 11/10 = 23100, exact
    assert.equal(result.total.amount_minor, 23_100);
  });

  it('rounds once, half-up away from zero, after every factor', async () => {
    const contract = await variant((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({
        ...rule,
        quantity_inputs: [],
        // 7000 x 1/3 = 2333.33 -> 2333 ; x 3 applied before division -> exact 7000
        conditional_factors: [{ input: 'add_breakfast', factor: { n: 1, d: 3 } }],
      })),
    }));
    const result = expectResolved(resolve(contract, { nights: 1, add_breakfast: true }));
    assert.equal(result.total.amount_minor, 2_333);
  });

  it('keeps sum(line_items) === total', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 4, add_breakfast: true }));
    const summed = sumMoney(result.currency, result.line_items.map((l) => l.amount));
    assert.equal(summed.amount_minor, result.total.amount_minor);
  });

  it('produces deterministic line ids from rule and offering', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 1 }));
    assert.equal(result.line_items[0]?.line_id, 'prc_room_nightly:off_room_1');
  });

  it('prices the services fixture with its own currency', async () => {
    const contract = await hashedServicesContract();
    const result = expectResolved(resolve(contract, { quantity: 3 }));
    assert.equal(result.currency, 'EUR');
    assert.equal(result.total.amount_minor, 13_500);
  });
});

describe('selection', () => {
  it('chooses the lowest amount when the contract says so', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 1, guests: 2 }));
    assert.equal(result.line_items[0]?.offering_id, 'off_room_1');
  });

  it('refuses to guess when no strategy is declared', async () => {
    const contract = await variant((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => {
        const copy = { ...rule } as Record<string, unknown>;
        delete copy['selection'];
        return copy;
      }),
    }));
    const result = resolve(contract, { nights: 1, guests: 2 });
    assert.equal(result.status, 'unresolvable');
    if (result.status !== 'unresolvable') return;
    assert.equal(result.reasons[0]?.code, 'ambiguous_offering_selection');
    assert.equal(result.reasons[0]?.pricing_rule_id, 'prc_room_nightly');
  });

  it('is unambiguous when the rules narrow to one candidate', async () => {
    const contract = await variant((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => {
        const copy = { ...rule } as Record<string, unknown>;
        delete copy['selection'];
        return copy;
      }),
    }));
    // guests: 4 leaves only the larger room
    const result = expectResolved(resolve(contract, { nights: 1, guests: 4 }));
    assert.equal(result.line_items[0]?.offering_id, 'off_room_2');
  });
});

describe('rules', () => {
  it('filters candidates against an input', async () => {
    const contract = await hashedLodgingContract();
    const result = expectResolved(resolve(contract, { nights: 1, guests: 4 }));
    assert.equal(result.line_items[0]?.offering_id, 'off_room_2');
    assert.equal(result.total.amount_minor, 12_500);
  });

  it('records applied rules in explicit contract array order', async () => {
    const contract = await variant((c) => ({
      ...c,
      rules: [
        { id: 'rul_a', type: 'filter_offerings', offering_type: 'rooms', field: 'sleeps', op: 'gte', input: 'guests' },
        { id: 'rul_b', type: 'require_offering', offering_type: 'rooms' },
        { id: 'rul_c', type: 'filter_offerings', offering_type: 'rooms', field: 'sleeps', op: 'lte', value: 4 },
      ],
    }));
    const result = expectResolved(resolve(contract, { nights: 1, guests: 2 }));
    assert.deepEqual(result.line_items[0]?.applied_rules, ['rul_a', 'rul_b', 'rul_c']);
  });

  it('reverses selection when the ordering of filters changes the survivors', async () => {
    const contract = await variant((c) => ({
      ...c,
      rules: [
        { id: 'rul_only_large', type: 'filter_offerings', offering_type: 'rooms', field: 'sleeps', op: 'gte', value: 4 },
      ],
    }));
    const result = expectResolved(resolve(contract, { nights: 1, guests: 2 }));
    assert.equal(result.line_items[0]?.offering_id, 'off_room_2');
  });

  it('gates a type on a boolean input with enable_when', async () => {
    const contract = await variant((c) => ({
      ...c,
      rules: [{ id: 'rul_gate', type: 'enable_when', offering_type: 'rooms', input: 'add_breakfast' }],
    }));
    const off = resolve(contract, { nights: 1, add_breakfast: false });
    assert.equal(off.status, 'unresolvable');
    if (off.status === 'unresolvable') assert.equal(off.reasons[0]?.code, 'no_priceable_offerings');

    const on = expectResolved(resolve(contract, { nights: 1, add_breakfast: true }));
    assert.equal(on.line_items.length, 1);
  });

  it('fails when a required offering type has no candidate', async () => {
    const contract = await variant((c) => ({
      ...c,
      rules: [
        { id: 'rul_capacity', type: 'filter_offerings', offering_type: 'rooms', field: 'sleeps', op: 'gte', input: 'guests' },
        { id: 'rul_required', type: 'require_offering', offering_type: 'rooms' },
      ],
    }));
    const result = resolve(contract, { nights: 1, guests: 8 });
    assert.equal(result.status, 'unresolvable');
    if (result.status !== 'unresolvable') return;
    assert.equal(result.reasons[0]?.code, 'required_offering_unavailable');
    assert.equal(result.reasons[0]?.offering_type, 'rooms');
  });

  it('skips inactive offerings', async () => {
    const contract = await variant((c) => ({
      ...c,
      offerings: {
        ...c.offerings,
        items: c.offerings.items.map((item) =>
          item.id === 'off_room_1' ? { ...item, active: false } : item,
        ),
      },
    }));
    const result = expectResolved(resolve(contract, { nights: 1, guests: 2 }));
    assert.equal(result.line_items[0]?.offering_id, 'off_room_2');
  });
});

describe('currency consistency', () => {
  it('refuses to mix currencies across line items', async () => {
    const contract = await variant((c) => ({
      ...c,
      offerings: {
        types: [
          ...c.offerings.types,
          {
            key: 'extras',
            label: 'Extras',
            label_singular: 'Extra',
            fields: [
              { key: 'name', label: 'Name', type: 'text', required: true },
              { key: 'price', label: 'Price', type: 'money' },
            ],
            list_columns: ['name', 'price'],
          },
        ],
        items: [
          ...c.offerings.items,
          {
            id: 'off_extra_1',
            type: 'extras',
            active: true,
            values: { name: 'Airport transfer', price: { currency: 'EUR', amount_minor: 3_000 } },
          },
        ],
      },
      pricing: [
        ...c.pricing,
        { id: 'prc_extra', offering_type: 'extras', base_field: 'price', selection: 'lowest_amount' },
      ],
    }));
    const result = resolve(contract, { nights: 1 });
    assert.equal(result.status, 'unresolvable');
    if (result.status !== 'unresolvable') return;
    assert.equal(result.reasons[0]?.code, 'currency_mismatch');
  });
});

describe('BigInt boundaries', () => {
  /** Single candidate priced at the ceiling, so selection cannot interfere. */
  async function ceilingContract(): Promise<CommerceContractV0> {
    return variant((c) => ({
      ...c,
      offerings: {
        ...c.offerings,
        items: c.offerings.items.map((item) => {
          if (item.id === 'off_room_2') return { ...item, active: false };
          if (item.id !== 'off_room_1') return item;
          return {
            ...item,
            values: { ...item.values, base_rate: { currency: 'USD', amount_minor: MAX_AMOUNT_MINOR } },
          };
        }),
      },
    }));
  }

  it('resolves at the maximum permitted amount', async () => {
    const result = expectResolved(resolve(await ceilingContract(), { nights: 1, guests: 2 }));
    assert.equal(result.total.amount_minor, MAX_AMOUNT_MINOR);
  });

  it('reports an overflow rather than throwing', async () => {
    const result = resolve(await ceilingContract(), { nights: 2, guests: 2 });
    assert.equal(result.status, 'unresolvable');
    if (result.status !== 'unresolvable') return;
    assert.ok(result.reasons.some((r) => r.code === 'amount_overflow'));
  });

  it('fails loudly when any candidate overflows, rather than silently dropping it', async () => {
    // room_1 at the ceiling overflows at 2 nights; room_2 alone would price
    // fine. Surfacing the fault is safer than quietly quoting the other room.
    const contract = await variant((c) => ({
      ...c,
      offerings: {
        ...c.offerings,
        items: c.offerings.items.map((item) =>
          item.id === 'off_room_1'
            ? { ...item, values: { ...item.values, base_rate: { currency: 'USD', amount_minor: MAX_AMOUNT_MINOR } } }
            : item,
        ),
      },
    }));
    const result = resolve(contract, { nights: 2, guests: 2 });
    assert.equal(result.status, 'unresolvable');
  });
});

describe('missing base price', () => {
  it('reports an offering with no money value for the base field', async () => {
    const contract = await variant((c) => ({
      ...c,
      offerings: {
        ...c.offerings,
        items: c.offerings.items.map((item) => {
          if (item.id !== 'off_room_1' && item.id !== 'off_room_2') return item;
          const values = { ...item.values } as Record<string, unknown>;
          delete values['base_rate'];
          return { ...item, values };
        }),
      },
    }));
    const result = resolve(contract, { nights: 1, guests: 2 });
    assert.equal(result.status, 'unresolvable');
    if (result.status !== 'unresolvable') return;
    assert.equal(result.reasons[0]?.code, 'missing_base_price');
  });
});

describe('contract variants remain valid', () => {
  it('the selection field passes contract validation', async () => {
    const contract = await hashedLodgingContract();
    assert.equal(validateContract(contract).ok, true);
  });

  it('rejects an unknown selection strategy', async () => {
    const contract = await variant((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, selection: 'cheapest_ever' })),
    }));
    const result = validateContract(contract);
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.issues.some((i) => i.path.endsWith('/selection')));
  });
});
