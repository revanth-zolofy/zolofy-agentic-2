import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { canonicalize, canonicalBytes } from '../src/canonical/jcs.ts';
import { commercialContent, commercialLeafPaths, isPathWithin } from '../src/canonical/commercial-content.ts';
import { ContractValidationError } from '../src/errors.ts';
import { syntheticLodgingContract } from './fixtures/synthetic.ts';

function codeOf(error: unknown): string {
  assert.ok(error instanceof ContractValidationError);
  return error.issues[0]?.code ?? '';
}

describe('canonical JSON', () => {
  it('sorts object keys by UTF-16 code unit', () => {
    assert.equal(canonicalize({ b: 1, a: 2, C: 3 }), '{"C":3,"a":2,"b":1}');
  });

  it('is insensitive to insertion order', () => {
    const left = canonicalize({ alpha: 1, beta: { x: 1, y: 2 } });
    const right = canonicalize({ beta: { y: 2, x: 1 }, alpha: 1 });
    assert.equal(left, right);
  });

  it('orders keys by code unit, not by locale', () => {
    // 'Z' (0x5A) sorts before 'a' (0x61) in UTF-16 order.
    assert.equal(canonicalize({ a: 1, Z: 2 }), '{"Z":2,"a":1}');
  });

  it('orders astral-plane keys by code unit', () => {
    // U+1F600 encodes as surrogate 0xD83D..., which is above 'z' (0x7A).
    const text = canonicalize({ '\u{1F600}': 1, z: 2 });
    assert.ok(text.indexOf('"z"') < text.indexOf('\\ud83d'.toLowerCase()) || text.startsWith('{"z"'));
  });

  it('emits no insignificant whitespace', () => {
    const text = canonicalize({ a: [1, 2], b: { c: 'd' } });
    assert.equal(text, '{"a":[1,2],"b":{"c":"d"}}');
    assert.equal(/\s/.test(text), false);
  });

  it('preserves array order', () => {
    assert.equal(canonicalize([3, 1, 2]), '[3,1,2]');
    assert.notEqual(canonicalize([1, 2]), canonicalize([2, 1]));
  });

  it('omits absent optional fields rather than emitting undefined', () => {
    assert.equal(canonicalize({ a: 1, b: undefined }), '{"a":1}');
  });

  it('encodes UTF-8 bytes', () => {
    const bytes = canonicalBytes({ k: 'é' });
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(new TextDecoder().decode(bytes), '{"k":"é"}');
  });
});

describe('NFC normalization', () => {
  it('treats composed and decomposed strings as identical', () => {
    const composed = 'Café'; // é as one code point
    const decomposed = 'Café'; // e + combining acute
    assert.notEqual(composed, decomposed);
    assert.equal(canonicalize({ name: composed }), canonicalize({ name: decomposed }));
  });

  it('treats composed and decomposed keys as identical', () => {
    assert.equal(canonicalize({ 'café': 1 }), canonicalize({ 'café': 1 }));
  });

  it('rejects two keys that collapse to the same NFC form', () => {
    assert.throws(
      () => canonicalize({ 'café': 1, 'café': 2 }),
      (e: unknown) => codeOf(e) === 'NON_CANONICAL_VALUE',
    );
  });
});

describe('restricted numeric domain', () => {
  it('accepts integers', () => {
    assert.equal(canonicalize({ n: 0 }), '{"n":0}');
    assert.equal(canonicalize({ n: -42 }), '{"n":-42}');
  });

  it('normalizes negative zero', () => {
    assert.equal(canonicalize({ n: -0 }), '{"n":0}');
  });

  it('rejects fractional numbers', () => {
    assert.throws(() => canonicalize({ n: 1.5 }), (e: unknown) => codeOf(e) === 'NON_INTEGER_NUMBER');
  });

  it('rejects NaN and Infinity', () => {
    assert.throws(() => canonicalize({ n: NaN }), (e: unknown) => codeOf(e) === 'NON_CANONICAL_VALUE');
    assert.throws(() => canonicalize({ n: Infinity }), (e: unknown) => codeOf(e) === 'NON_CANONICAL_VALUE');
  });

  it('rejects unsafe integers', () => {
    assert.throws(() => canonicalize({ n: Number.MAX_SAFE_INTEGER + 2 }));
  });

  it('rejects BigInt, functions and symbols', () => {
    assert.throws(() => canonicalize({ n: 1n }));
    assert.throws(() => canonicalize({ f: () => 1 }));
    assert.throws(() => canonicalize({ s: Symbol('x') }));
  });
});

describe('hostile shapes', () => {
  it('rejects prototype-pollution keys', () => {
    assert.throws(
      () => canonicalize(JSON.parse('{"__proto__":{"polluted":true}}')),
      (e: unknown) => codeOf(e) === 'FORBIDDEN_KEY',
    );
    assert.throws(() => canonicalize({ constructor: 1 }), (e: unknown) => codeOf(e) === 'FORBIDDEN_KEY');
  });

  it('rejects excessive nesting', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 40; i += 1) deep = { nested: deep };
    assert.throws(() => canonicalize(deep), (e: unknown) => codeOf(e) === 'DEPTH_LIMIT');
  });

  it('rejects oversized arrays', () => {
    assert.throws(
      () => canonicalize(new Array(2_000).fill(1)),
      (e: unknown) => codeOf(e) === 'ARRAY_LIMIT',
    );
  });

  it('rejects oversized strings', () => {
    assert.throws(
      () => canonicalize({ s: 'x'.repeat(5_000) }),
      (e: unknown) => codeOf(e) === 'STRING_LIMIT',
    );
  });
});

describe('commercial content projection', () => {
  it('includes exactly the commercial fields', () => {
    const projected = commercialContent(syntheticLodgingContract());
    assert.deepEqual(
      Object.keys(projected).sort(),
      [
        'inputs',
        'merchant_id',
        'offerings',
        'policies',
        'pricing',
        'quote_ttl',
        'rules',
        'schema_version',
        'tax_treatment',
      ].sort(),
    );
  });

  it('excludes bookkeeping, metadata and trust', () => {
    const projected = commercialContent(syntheticLodgingContract());
    for (const excluded of [
      'contract_id',
      'version',
      'status',
      'contract_hash',
      'metadata',
      'trust',
      'created_at',
      'updated_at',
    ]) {
      assert.equal(excluded in projected, false, excluded);
    }
  });

  it('enumerates leaf paths for the trust gate', () => {
    const paths = commercialLeafPaths(syntheticLodgingContract());
    assert.ok(paths.includes('/merchant_id'));
    assert.ok(paths.includes('/offerings/items/1/values/base_rate/amount_minor'));
    assert.ok(paths.includes('/quote_ttl/seconds'));
    assert.equal(paths.some((p) => p.startsWith('/metadata')), false);
    assert.equal(paths.some((p) => p.startsWith('/trust')), false);
  });

  it('matches ancestors correctly', () => {
    assert.equal(isPathWithin('/a/b/c', '/a/b'), true);
    assert.equal(isPathWithin('/a/b', '/a/b'), true);
    assert.equal(isPathWithin('/a/bc', '/a/b'), false);
    assert.equal(isPathWithin('/a', '/a/b'), false);
  });
});
