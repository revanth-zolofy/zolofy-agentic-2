/* The seed routes used to be unauthenticated GETs that wrote to the
 * authoritative catalog. These prove the two independent conditions that
 * now stand in front of them. */

import { strict as assert } from 'node:assert';
import { afterEach, describe, it } from 'node:test';

import { SeedGuardError, convexAdminKey, requireSeedAuthorization } from './_guard';

const ADMIN = 'seed-test-admin-password';
const saved = { ...process.env };

afterEach(() => {
  for (const key of ['OC_CORE_ADMIN_PASSWORD', 'CONVEX_ADMIN_KEY', 'ALLOW_CATALOG_SEED', 'VERCEL_ENV']) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function request(authorization?: string): Request {
  return new Request('https://example.test/api/seed', {
    method: 'POST',
    headers: authorization === undefined ? {} : { authorization },
  });
}

function statusOf(run: () => void): number {
  try { run(); return 200; } catch (error) {
    assert.ok(error instanceof SeedGuardError, `expected SeedGuardError, got ${String(error)}`);
    return error.status;
  }
}

describe('seed route authorization', () => {
  it('refuses an anonymous caller', () => {
    delete process.env.VERCEL_ENV;
    process.env.OC_CORE_ADMIN_PASSWORD = ADMIN;
    assert.equal(statusOf(() => requireSeedAuthorization(request())), 401);
  });

  it('refuses a wrong password', () => {
    delete process.env.VERCEL_ENV;
    process.env.OC_CORE_ADMIN_PASSWORD = ADMIN;
    assert.equal(statusOf(() => requireSeedAuthorization(request('Bearer nope'))), 401);
  });

  it('accepts the operator password outside production', () => {
    delete process.env.VERCEL_ENV;
    process.env.OC_CORE_ADMIN_PASSWORD = ADMIN;
    assert.equal(statusOf(() => requireSeedAuthorization(request(`Bearer ${ADMIN}`))), 200);
  });

  it('refuses even a correct password on production without an explicit opt-in', () => {
    process.env.VERCEL_ENV = 'production';
    process.env.OC_CORE_ADMIN_PASSWORD = ADMIN;
    delete process.env.ALLOW_CATALOG_SEED;
    /* The point of the second condition: being an operator is not the same
     * question as whether this deployment may be seeded at all. */
    assert.equal(statusOf(() => requireSeedAuthorization(request(`Bearer ${ADMIN}`))), 403);
  });

  it('allows a production seed only when both conditions are met', () => {
    process.env.VERCEL_ENV = 'production';
    process.env.OC_CORE_ADMIN_PASSWORD = ADMIN;
    process.env.ALLOW_CATALOG_SEED = 'true';
    assert.equal(statusOf(() => requireSeedAuthorization(request(`Bearer ${ADMIN}`))), 200);
    assert.equal(statusOf(() => requireSeedAuthorization(request())), 401);
  });

  it('fails closed when no operator password is configured', () => {
    delete process.env.VERCEL_ENV;
    delete process.env.OC_CORE_ADMIN_PASSWORD;
    assert.equal(statusOf(() => requireSeedAuthorization(request(`Bearer ${ADMIN}`))), 503);
  });

  it('fails closed when the Convex admin key is missing', () => {
    delete process.env.CONVEX_ADMIN_KEY;
    assert.equal(statusOf(() => { convexAdminKey(); }), 503);
  });
});
