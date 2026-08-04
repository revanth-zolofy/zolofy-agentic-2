import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { withContractHash } from '../src/hash/contract-hash.ts';
import { SCHEMA_ID } from '../src/schema-id.ts';
import { ContractValidationError } from '../src/errors.ts';
import {
  assertMerchantScope,
  assertValidContract,
  loadContract,
  structuralScan,
  validateContract,
} from '../src/contract/validate.ts';
import type { CommerceContractV0 } from '../src/contract/types.ts';
import { hashedLodgingContract, hashedServicesContract, syntheticLodgingContract } from './fixtures/synthetic.ts';

/** Mutate a hashed fixture and re-hash so only the field under test fails. */
async function rehash(mutate: (c: CommerceContractV0) => unknown): Promise<unknown> {
  const base = await hashedLodgingContract();
  const changed = mutate(structuredClone(base)) as CommerceContractV0;
  return withContractHash(changed);
}

/**
 * Mutate without re-hashing. Required when the mutation is deliberately
 * non-canonicalizable (e.g. a float), since hashing would reject it first —
 * `validateContract` only checks hash *format*, so the stale hash is fine.
 */
async function mutated(mutate: (c: CommerceContractV0) => unknown): Promise<unknown> {
  const base = await hashedLodgingContract();
  return mutate(structuredClone(base));
}

function codes(input: unknown): string[] {
  const result = validateContract(input);
  return result.ok ? [] : result.issues.map((i) => i.code);
}

describe('valid fixtures', () => {
  it('accepts the synthetic lodging contract', async () => {
    const contract = await hashedLodgingContract();
    const result = validateContract(contract);
    assert.equal(result.ok, true, JSON.stringify(result.ok ? [] : result.issues, null, 2));
  });

  it('accepts the synthetic services contract', async () => {
    const contract = await hashedServicesContract();
    assert.equal(validateContract(contract).ok, true);
  });

  it('loads with hash verification', async () => {
    const result = await loadContract(await hashedLodgingContract());
    assert.equal(result.ok, true);
  });
});

describe('schema version', () => {
  it('rejects a mismatched schema version', async () => {
    const input = await rehash((c) => ({ ...c, schema_version: 'opencommerce.contract/v1' }));
    assert.ok(codes(input).includes('SCHEMA_VERSION_MISMATCH'));
  });

  it('exports the pinned identifier', () => {
    assert.equal(SCHEMA_ID, 'opencommerce.contract/v0');
  });
});

describe('structural security limits', () => {
  it('rejects prototype-pollution keys anywhere', () => {
    const hostile = JSON.parse('{"metadata":{"__proto__":{"admin":true}}}');
    assert.ok(structuralScan(hostile).some((i) => i.code === 'FORBIDDEN_KEY'));
    const nested = JSON.parse('{"a":{"b":{"constructor":1}}}');
    assert.ok(structuralScan(nested).some((i) => i.code === 'FORBIDDEN_KEY'));
  });

  it('does not pollute Object.prototype while scanning', () => {
    structuralScan(JSON.parse('{"__proto__":{"polluted":"yes"}}'));
    assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
  });

  it('rejects excessive nesting', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 40; i += 1) deep = { n: deep };
    assert.ok(structuralScan(deep).some((i) => i.code === 'DEPTH_LIMIT'));
  });

  it('rejects oversized arrays', () => {
    assert.ok(structuralScan({ xs: new Array(2_000).fill(1) }).some((i) => i.code === 'ARRAY_LIMIT'));
  });

  it('rejects oversized strings', () => {
    assert.ok(structuralScan({ s: 'x'.repeat(9_000) }).some((i) => i.code === 'STRING_LIMIT'));
  });

  it('rejects oversized keys', () => {
    assert.ok(structuralScan({ ['k'.repeat(300)]: 1 }).some((i) => i.code === 'KEY_LIMIT'));
  });

  it('rejects non-integer numbers anywhere in a document', () => {
    assert.ok(structuralScan({ n: 1.5 }).some((i) => i.code === 'NON_INTEGER_NUMBER'));
  });

  it('rejects NaN and Infinity', () => {
    assert.ok(structuralScan({ n: NaN }).some((i) => i.code === 'NON_CANONICAL_VALUE'));
    assert.ok(structuralScan({ n: Infinity }).some((i) => i.code === 'NON_CANONICAL_VALUE'));
  });
});

describe('identity and duplicates', () => {
  it('requires merchant_id', async () => {
    const input = await rehash((c) => {
      const copy = { ...c } as Record<string, unknown>;
      delete copy['merchant_id'];
      return copy;
    });
    assert.ok(codes(input).includes('UNEXPECTED_TYPE'));
  });

  it('rejects a malformed merchant_id', async () => {
    const input = await rehash((c) => ({ ...c, merchant_id: 'has spaces/and/slashes' }));
    assert.ok(codes(input).includes('UNEXPECTED_TYPE'));
  });

  it('rejects duplicate offering ids', async () => {
    const input = await rehash((c) => {
      const items = [...c.offerings.items];
      const first = items[0];
      const second = items[1];
      if (first && second) items[1] = { ...second, id: first.id };
      return { ...c, offerings: { ...c.offerings, items } };
    });
    assert.ok(codes(input).includes('DUPLICATE_ID'));
  });

  it('rejects duplicate offering type keys', async () => {
    const input = await rehash((c) => {
      const types = [...c.offerings.types];
      const first = types[0];
      const second = types[1];
      if (first && second) types[1] = { ...second, key: first.key };
      return { ...c, offerings: { ...c.offerings, types } };
    });
    assert.ok(codes(input).includes('DUPLICATE_ID'));
  });

  it('rejects duplicate input keys', async () => {
    const input = await rehash((c) => {
      const inputs = [...c.inputs];
      const first = inputs[0];
      if (first) inputs.push({ ...first });
      return { ...c, inputs };
    });
    assert.ok(codes(input).includes('DUPLICATE_ID'));
  });

  it('rejects duplicate pricing rule ids', async () => {
    const input = await rehash((c) => {
      const pricing = [...c.pricing];
      const first = pricing[0];
      if (first) pricing.push({ ...first });
      return { ...c, pricing };
    });
    assert.ok(codes(input).includes('DUPLICATE_ID'));
  });
});

describe('reference integrity', () => {
  it('rejects an offering whose type does not exist', async () => {
    const input = await rehash((c) => {
      const items = [...c.offerings.items];
      const first = items[0];
      if (first) items[0] = { ...first, type: 'ghost_type' };
      return { ...c, offerings: { ...c.offerings, items } };
    });
    assert.ok(codes(input).includes('UNKNOWN_REFERENCE'));
  });

  it('rejects a value not declared on its offering type', async () => {
    const input = await rehash((c) => {
      const items = [...c.offerings.items];
      const first = items[0];
      if (first) items[0] = { ...first, values: { ...first.values, undeclared: 'x' } };
      return { ...c, offerings: { ...c.offerings, items } };
    });
    assert.ok(codes(input).includes('UNKNOWN_FIELD'));
  });

  it('rejects pricing whose base_field is not a money field', async () => {
    const input = await rehash((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, base_field: 'sleeps' })),
    }));
    assert.ok(codes(input).includes('UNEXPECTED_TYPE'));
  });

  it('rejects pricing referencing an unknown input', async () => {
    const input = await rehash((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, quantity_inputs: ['ghost_input'] })),
    }));
    assert.ok(codes(input).includes('UNKNOWN_REFERENCE'));
  });

  it('rejects a quantity input that is not an integer input', async () => {
    const input = await rehash((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, quantity_inputs: ['add_breakfast'] })),
    }));
    assert.ok(codes(input).includes('UNEXPECTED_TYPE'));
  });

  it('rejects a rule comparing against both a literal and an input', async () => {
    const input = await rehash((c) => ({
      ...c,
      rules: c.rules.map((rule) => ({ ...rule, value: 2, input: 'guests' })),
    }));
    assert.ok(codes(input).includes('UNEXPECTED_TYPE'));
  });

  it('rejects a list column that references no field', async () => {
    const input = await rehash((c) => {
      const types = [...c.offerings.types];
      const first = types[0];
      if (first) types[0] = { ...first, list_columns: ['name', 'ghost'] };
      return { ...c, offerings: { ...c.offerings, types } };
    });
    assert.ok(codes(input).includes('UNKNOWN_REFERENCE'));
  });
});

describe('commercial values', () => {
  it('rejects an unsupported currency', async () => {
    const input = await rehash((c) => {
      const items = [...c.offerings.items];
      const room = items[1];
      if (room) {
        // Deliberately unsupported currency; the type system rejects it too,
        // so the cast is what lets us exercise the runtime validator.
        const unsupported = { currency: 'GBP', amount_minor: 100 } as never;
        items[1] = { ...room, values: { ...room.values, base_rate: unsupported } };
      }
      return { ...c, offerings: { ...c.offerings, items } };
    });
    assert.ok(codes(input).includes('UNSUPPORTED_CURRENCY'));
  });

  it('rejects a fractional money amount', () => {
    const contract = structuredClone(syntheticLodgingContract()) as unknown as Record<string, never>;
    const items = (contract['offerings'] as never as { items: { values: Record<string, unknown> }[] }).items;
    const room = items[1];
    if (room) room.values['base_rate'] = { currency: 'USD', amount_minor: 12.5 };
    // The structural scan catches fractional numbers before semantic checks.
    assert.ok(structuralScan(contract).some((i) => i.code === 'NON_INTEGER_NUMBER'));
  });

  it('rejects an amount beyond MAX_AMOUNT_MINOR', async () => {
    const input = await rehash((c) => {
      const items = [...c.offerings.items];
      const room = items[1];
      if (room) {
        items[1] = {
          ...room,
          values: { ...room.values, base_rate: { currency: 'USD', amount_minor: 5_000_000_000_000 } },
        };
      }
      return { ...c, offerings: { ...c.offerings, items } };
    });
    assert.ok(codes(input).includes('AMOUNT_OVERFLOW'));
  });

  it('rejects a floating-point pricing factor', async () => {
    const input = await mutated((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, factor: { n: 1.5, d: 2 } })),
    }));
    const found = codes(input);
    assert.ok(found.includes('INVALID_RATIONAL') || found.includes('NON_INTEGER_NUMBER'));
  });

  it('also refuses to canonicalize a floating-point factor', async () => {
    // Defence in depth: floats cannot even reach the hash preimage.
    const input = await mutated((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, factor: { n: 1.5, d: 2 } })),
    }));
    await assert.rejects(
      async () => withContractHash(input as CommerceContractV0),
      (e: unknown) => {
        assert.ok(e instanceof ContractValidationError);
        assert.equal(e.issues[0]?.code, 'NON_INTEGER_NUMBER');
        return true;
      },
    );
  });

  it('rejects a zero denominator', async () => {
    const input = await rehash((c) => ({
      ...c,
      pricing: c.pricing.map((rule) => ({ ...rule, factor: { n: 1, d: 0 } })),
    }));
    assert.ok(codes(input).includes('INVALID_RATIONAL'));
  });

  it('rejects an out-of-range quote_ttl', async () => {
    const tooLong = await rehash((c) => ({ ...c, quote_ttl: { seconds: 999_999_999 } }));
    assert.ok(codes(tooLong).includes('NUMBER_OUT_OF_RANGE'));
    const tooShort = await rehash((c) => ({ ...c, quote_ttl: { seconds: 0 } }));
    assert.ok(codes(tooShort).includes('NUMBER_OUT_OF_RANGE'));
  });

  it('rejects a fractional tax rate', async () => {
    const input = await mutated((c) => ({ ...c, tax_treatment: { mode: 'tax_exclusive', rate_bps: 5.5 } }));
    assert.ok(codes(input).includes('NON_INTEGER_NUMBER'));
  });
});

describe('metadata is a flat string map', () => {
  it('rejects nested objects', async () => {
    const input = await rehash((c) => ({ ...c, metadata: { nested: { a: 'b' } } }));
    assert.ok(codes(input).includes('METADATA_NOT_FLAT'));
  });

  it('rejects non-string values', async () => {
    const input = await rehash((c) => ({ ...c, metadata: { count: 3 } }));
    assert.ok(codes(input).includes('METADATA_NOT_FLAT'));
  });

  it('rejects arrays', async () => {
    const input = await rehash((c) => ({ ...c, metadata: { list: ['a'] } }));
    assert.ok(codes(input).includes('METADATA_NOT_FLAT'));
  });

  it('accepts flat string entries', async () => {
    const input = await rehash((c) => ({ ...c, metadata: { locale: 'en-GB', channel: 'web' } }));
    assert.equal(validateContract(input).ok, true);
  });
});

describe('trust annotations', () => {
  it('rejects a path that resolves to nothing commercial', async () => {
    const input = await rehash((c) => ({
      ...c,
      trust: [{ path: '/metadata/locale', state: 'confirmed' as const }],
    }));
    assert.ok(codes(input).includes('DANGLING_TRUST_PATH'));
  });

  it('rejects duplicate trust paths', async () => {
    const input = await rehash((c) => ({
      ...c,
      trust: [
        { path: '/offerings/items/1/values/base_rate', state: 'confirmed' as const },
        { path: '/offerings/items/1/values/base_rate', state: 'extracted' as const },
      ],
    }));
    assert.ok(codes(input).includes('DUPLICATE_ID'));
  });

  it('rejects an unknown review state', async () => {
    const input = await rehash((c) => ({
      ...c,
      trust: [{ path: '/offerings/items/1/values/base_rate', state: 'approved' }],
    }));
    assert.ok(codes(input).includes('UNEXPECTED_TYPE'));
  });
});

describe('unknown top-level fields', () => {
  it('rejects anything outside the v0 shape', async () => {
    const input = await rehash((c) => ({ ...c, surprise: 'value' }));
    assert.ok(codes(input).includes('UNKNOWN_FIELD'));
  });
});

describe('hash verification on load', () => {
  it('rejects a contract whose declared hash does not match', async () => {
    const contract = await hashedLodgingContract();
    const tampered = structuredClone(contract);
    const room = tampered.offerings.items[1];
    if (room) {
      (room.values as Record<string, unknown>)['base_rate'] = { currency: 'USD', amount_minor: 1 };
    }
    const result = await loadContract(tampered);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.issues[0]?.code, 'HASH_MISMATCH');
  });
});

describe('tenant boundary', () => {
  it('accepts a contract owned by the acting merchant', async () => {
    const contract = await hashedLodgingContract();
    assert.doesNotThrow(() => assertMerchantScope(contract.merchant_id, contract));
  });

  it('rejects a contract belonging to another merchant', async () => {
    const contract = await hashedLodgingContract();
    assert.throws(
      () => assertMerchantScope('mrc_someone_else', contract),
      (e: unknown) => {
        assert.ok(e instanceof ContractValidationError);
        assert.equal(e.issues[0]?.code, 'MERCHANT_SCOPE_MISMATCH');
        return true;
      },
    );
  });
});

describe('assertValidContract', () => {
  it('throws with the full issue list', () => {
    assert.throws(
      () => assertValidContract({ schema_version: 'wrong' }),
      (e: unknown) => {
        assert.ok(e instanceof ContractValidationError);
        assert.ok(e.issues.length > 1);
        return true;
      },
    );
  });
});
