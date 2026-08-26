/* ------------------------------------------------------------------ */
/*  The Convex write boundary, proved.                                 */
/*                                                                     */
/*  These exercise the guard the six previously-unauthenticated Convex  */
/*  mutations now sit behind, plus the shape of the arguments those     */
/*  mutations accept. A regression here is a re-opened P0, so the       */
/*  assertions are written against the property that matters -- an      */
/*  anonymous caller cannot write -- rather than against wording.       */
/* ------------------------------------------------------------------ */

import { strict as assert } from 'node:assert';
import { after, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

import { assertTrustedServer } from './_trustedServer';

const KEY = 'test-convex-admin-key-0123456789';
const originalKey = process.env.CONVEX_ADMIN_KEY;
after(() => { process.env.CONVEX_ADMIN_KEY = originalKey; });

function source(file: string): string {
  return readFileSync(new URL(file, import.meta.url), 'utf8');
}

describe('assertTrustedServer', () => {
  it('refuses an anonymous caller that presents no key', () => {
    process.env.CONVEX_ADMIN_KEY = KEY;
    assert.throws(() => assertTrustedServer(undefined), /Unauthorized/);
    assert.throws(() => assertTrustedServer(''), /Unauthorized/);
    assert.throws(() => assertTrustedServer(null), /Unauthorized/);
  });

  it('refuses a wrong key, including one that is a prefix of the real one', () => {
    process.env.CONVEX_ADMIN_KEY = KEY;
    assert.throws(() => assertTrustedServer('wrong'), /Unauthorized/);
    assert.throws(() => assertTrustedServer(KEY.slice(0, -1)), /Unauthorized/);
    assert.throws(() => assertTrustedServer(`${KEY}x`), /Unauthorized/);
  });

  it('refuses a non-string, so a crafted payload cannot slip past the compare', () => {
    process.env.CONVEX_ADMIN_KEY = KEY;
    for (const value of [42, {}, [], true, { toString: () => KEY }]) {
      assert.throws(() => assertTrustedServer(value), /Unauthorized/);
    }
  });

  it('FAILS CLOSED when the deployment has no key configured', () => {
    delete process.env.CONVEX_ADMIN_KEY;
    /* The important half: absent configuration must not mean "allow". */
    assert.throws(() => assertTrustedServer('anything'), /not configured/);
    assert.throws(() => assertTrustedServer(undefined), /not configured/);
  });

  it('refuses a key too short to be worth having', () => {
    process.env.CONVEX_ADMIN_KEY = 'short';
    assert.throws(() => assertTrustedServer('short'), /at least/);
  });

  it('accepts the correct key', () => {
    process.env.CONVEX_ADMIN_KEY = KEY;
    assert.doesNotThrow(() => assertTrustedServer(KEY));
  });
});

describe('the six mutations that were unauthenticated', () => {
  const products = source('./merchantProducts.ts');
  const seed = source('./seedCatalog.ts');
  const ucp = source('./ucp.ts');

  it('gates every catalog write on the trusted-server key', () => {
    for (const name of ['create', 'update', 'remove']) {
      const start = products.indexOf(`export const ${name} = mutation({`);
      assert.notEqual(start, -1, `${name} should still exist`);
      const body = products.slice(start, products.indexOf('});', start));
      assert.match(body, /adminKey: v\.string\(\)/, `${name} must take adminKey`);
      assert.match(body, /assertTrustedServer\(args\.adminKey\)/, `${name} must check it`);
    }
  });

  it('gates both seed mutations on the trusted-server key', () => {
    for (const name of ['seedInitialCatalog', 'seedDemoProducts']) {
      const start = seed.indexOf(`export const ${name} = mutation({`);
      assert.notEqual(start, -1, `${name} should still exist`);
      const body = seed.slice(start, start + 400);
      assert.match(body, /adminKey: v\.string\(\)/, `${name} must take adminKey`);
      assert.match(body, /assertTrustedServer\(args\.adminKey\)/, `${name} must check it`);
    }
  });

  it('leaves catalog READS public and ungated', () => {
    for (const name of ['getAll', 'getById']) {
      const start = products.indexOf(`export const ${name} = query({`);
      assert.notEqual(start, -1, `${name} must remain a public query`);
      const body = products.slice(start, products.indexOf('});', start));
      assert.doesNotMatch(body, /assertTrustedServer/, `${name} must stay readable`);
      assert.doesNotMatch(body, /adminKey/, `${name} must not demand a key`);
    }
  });

  it('no longer exposes a public mutation that accepts a price', () => {
    /* The original hole: `createEphemeralSku` was a public mutation whose
     * `price` and `status` came from the caller. */
    assert.doesNotMatch(ucp, /createEphemeralSku = mutation\(/);
    assert.match(ucp, /insertEphemeralSku = internalMutation\(/);
  });

  it('persists an ephemeral SKU only from an internal mutation', () => {
    const start = ucp.indexOf('export const insertEphemeralSku = internalMutation({');
    assert.notEqual(start, -1);
    /* Every call site of the insert must be an internal reference. */
    const callSites = [...ucp.matchAll(/runMutation\(\s*([A-Za-z.]+)/g)].map((m) => m[1]);
    assert.ok(callSites.length > 0, 'the insert should have callers');
    for (const site of callSites) {
      assert.match(site, /^internal\./, `insert must be called internally, saw ${site}`);
    }
  });

  it('derives price and expiry rather than accepting them', () => {
    const start = ucp.indexOf('export const createResolvedEphemeralSku = action({');
    assert.notEqual(start, -1, 'the deriving action must exist');
    const args = ucp.slice(start, ucp.indexOf('handler:', start));
    /* The public entry point takes a product and variables. Nothing else. */
    assert.match(args, /productId: v\.id\('merchantProducts'\)/);
    assert.match(args, /variables: v\.any\(\)/);
    assert.doesNotMatch(args, /price:/, 'price must not be a caller argument');
    assert.doesNotMatch(args, /status:/, 'status must not be a caller argument');
    assert.doesNotMatch(args, /expiresAt:/, 'expiry must not be a caller argument');
  });

  it('validates variables against merchant bounds before persisting', () => {
    assert.match(ucp, /assertVariablesWithinBounds/);
    const start = ucp.indexOf('export const createResolvedEphemeralSku = action({');
    const body = ucp.slice(start);
    assert.ok(
      body.indexOf('assertVariablesWithinBounds') < body.indexOf('runMutation'),
      'bounds must be checked before the row is written',
    );
  });
});

describe('no NEXT_PUBLIC value is used as a secret', () => {
  it('import auth reads a server-only variable with no public fallback', () => {
    const security = readFileSync(
      new URL('../app/api/opencommerce/import/_lib/security.ts', import.meta.url), 'utf8',
    );
    const fn = security.slice(security.indexOf('export function requireAuth'));
    const body = fn.slice(0, fn.indexOf('\n}'));
    assert.match(body, /process\.env\.OC_IMPORT_PASSWORD/);
    assert.doesNotMatch(
      body.replace(/\/\*[\s\S]*?\*\//g, ''),
      /NEXT_PUBLIC_ADMIN_PASSWORD/,
      'the public fallback must be gone from the code path',
    );
  });

  it('the legacy Merchant Lab holds no client-side password comparison', () => {
    const page = readFileSync(
      new URL('../app/merchant-lab/page.tsx', import.meta.url), 'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(page, /process\.env\.NEXT_PUBLIC_ADMIN_PASSWORD/);
    assert.doesNotMatch(page, /localStorage\.setItem\('zolofy_admin'/);
    /* And it holds no write bindings at all any more. */
    assert.doesNotMatch(page, /useMutation\(api\.merchantProducts/);
  });
});
