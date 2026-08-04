import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { webCryptoHasher } from '../src/hash/web-crypto-hasher.ts';
import {
  computeContractHash,
  contractPreimage,
  isContractHash,
  verifyContractHash,
  withContractHash,
} from '../src/hash/contract-hash.ts';
import type { CommerceContractV0 } from '../src/contract/types.ts';
import { hashedLodgingContract, syntheticLodgingContract } from './fixtures/synthetic.ts';

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('SHA-256 against published vectors', () => {
  // NIST FIPS 180-4 / RFC 6234 test vectors.
  it('hashes the empty string', async () => {
    assert.equal(
      await webCryptoHasher.sha256Hex(utf8('')),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes "abc"', async () => {
    assert.equal(
      await webCryptoHasher.sha256Hex(utf8('abc')),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes the 448-bit multi-block vector', async () => {
    assert.equal(
      await webCryptoHasher.sha256Hex(
        utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
      ),
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('hashes a million "a" characters', async () => {
    assert.equal(
      await webCryptoHasher.sha256Hex(utf8('a'.repeat(1_000_000))),
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });
});

describe('contract hash format', () => {
  it('is sha256:<64 lowercase hex>', async () => {
    const hash = await computeContractHash(syntheticLodgingContract());
    assert.match(hash, /^sha256:[0-9a-f]{64}$/);
    assert.equal(isContractHash(hash), true);
  });

  it('rejects malformed hashes', () => {
    assert.equal(isContractHash('sha256:ABC'), false);
    assert.equal(isContractHash('sha1:' + 'a'.repeat(64)), false);
    assert.equal(isContractHash('a'.repeat(64)), false);
    // uppercase hex is not canonical
    assert.equal(isContractHash('sha256:' + 'A'.repeat(64)), false);
    assert.equal(isContractHash(null), false);
  });
});

describe('hash stability', () => {
  it('is stable across key insertion order', async () => {
    const base = syntheticLodgingContract();
    const reordered = {
      created_at: base.created_at,
      quote_ttl: base.quote_ttl,
      offerings: base.offerings,
      merchant_id: base.merchant_id,
      schema_version: base.schema_version,
      inputs: base.inputs,
      pricing: base.pricing,
      rules: base.rules,
      policies: base.policies,
      tax_treatment: base.tax_treatment,
      metadata: base.metadata,
      trust: base.trust,
      contract_id: base.contract_id,
      version: base.version,
      status: base.status,
    };
    assert.equal(await computeContractHash(base), await computeContractHash(reordered as never));
  });

  it('produces a preimage containing only commercial fields', () => {
    const preimage = contractPreimage(syntheticLodgingContract());
    assert.ok(preimage.includes('"merchant_id"'));
    assert.ok(preimage.includes('"pricing"'));
    assert.equal(preimage.includes('"contract_id"'), false);
    assert.equal(preimage.includes('"metadata"'), false);
    assert.equal(preimage.includes('"trust"'), false);
  });
});

describe('fields excluded from the preimage do not move the hash', () => {
  const cases: { name: string; mutate: (c: CommerceContractV0) => CommerceContractV0 }[] = [
    { name: 'contract_id', mutate: (c) => ({ ...c, contract_id: 'ctr_other' }) },
    { name: 'version', mutate: (c) => ({ ...c, version: 99 }) },
    { name: 'status', mutate: (c) => ({ ...c, status: 'published' }) },
    { name: 'created_at', mutate: (c) => ({ ...c, created_at: '2030-01-01T00:00:00.000Z' }) },
    { name: 'updated_at', mutate: (c) => ({ ...c, updated_at: '2030-01-01T00:00:00.000Z' }) },
    { name: 'metadata', mutate: (c) => ({ ...c, metadata: { anything: 'changed' } }) },
    {
      name: 'trust',
      mutate: (c) => ({
        ...c,
        trust: [{ path: '/offerings/items/1/values/base_rate', state: 'confirmed' }],
      }),
    },
  ];

  for (const testCase of cases) {
    it(`ignores ${testCase.name}`, async () => {
      const original = await hashedLodgingContract();
      const changed = testCase.mutate(original);
      assert.equal(await computeContractHash(changed), original.contract_hash);
    });
  }
});

describe('fields included in the preimage do move the hash', () => {
  const cases: { name: string; mutate: (c: CommerceContractV0) => CommerceContractV0 }[] = [
    { name: 'merchant_id', mutate: (c) => ({ ...c, merchant_id: 'mrc_other' }) },
    {
      name: 'offerings',
      mutate: (c) => ({
        ...c,
        offerings: {
          ...c.offerings,
          items: c.offerings.items.map((item, index) =>
            index === 1
              ? { ...item, values: { ...item.values, base_rate: { currency: 'USD', amount_minor: 7_001 } } }
              : item,
          ),
        },
      }),
    },
    {
      name: 'inputs',
      mutate: (c) => ({ ...c, inputs: [...c.inputs, { key: 'extra', label: 'Extra', type: 'boolean' }] }),
    },
    {
      name: 'pricing',
      mutate: (c) => ({
        ...c,
        pricing: c.pricing.map((rule) => ({ ...rule, factor: { n: 2, d: 1 } })),
      }),
    },
    {
      name: 'rules',
      mutate: (c) => ({ ...c, rules: c.rules.map((rule) => ({ ...rule, op: 'lte' as const })) }),
    },
    {
      name: 'policies',
      mutate: (c) => ({ ...c, policies: c.policies.map((p) => ({ ...p, body: 'Different terms.' })) }),
    },
    { name: 'tax_treatment', mutate: (c) => ({ ...c, tax_treatment: { mode: 'tax_inclusive' } }) },
    { name: 'quote_ttl', mutate: (c) => ({ ...c, quote_ttl: { seconds: 1_800 } }) },
  ];

  for (const testCase of cases) {
    it(`changes with ${testCase.name}`, async () => {
      const original = await hashedLodgingContract();
      const changed = testCase.mutate(original);
      assert.notEqual(await computeContractHash(changed), original.contract_hash);
    });
  }
});

describe('verification', () => {
  it('accepts a contract whose hash matches', async () => {
    const contract = await hashedLodgingContract();
    const result = await verifyContractHash(contract);
    assert.equal(result.ok, true);
  });

  it('rejects a tampered commercial value', async () => {
    const contract = await hashedLodgingContract();
    const tampered: CommerceContractV0 = {
      ...contract,
      offerings: {
        ...contract.offerings,
        items: contract.offerings.items.map((item, index) =>
          index === 1
            ? { ...item, values: { ...item.values, base_rate: { currency: 'USD', amount_minor: 1 } } }
            : item,
        ),
      },
    };
    const result = await verifyContractHash(tampered);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.issues[0]?.code, 'HASH_MISMATCH');
  });

  it('rejects a malformed declared hash', async () => {
    const contract = await hashedLodgingContract();
    const result = await verifyContractHash({ ...contract, contract_hash: 'nope' });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.issues[0]?.code, 'INVALID_HASH_FORMAT');
  });

  it('withContractHash produces a self-consistent contract', async () => {
    const contract = (await withContractHash(syntheticLodgingContract())) as CommerceContractV0;
    const result = await verifyContractHash(contract);
    assert.equal(result.ok, true);
  });

  it('accepts an injected Hasher implementation', async () => {
    let called = 0;
    const spy = {
      async sha256Hex(bytes: Uint8Array): Promise<string> {
        called += 1;
        return webCryptoHasher.sha256Hex(bytes);
      },
    };
    await computeContractHash(syntheticLodgingContract(), spy);
    assert.equal(called, 1);
  });
});
