/* ------------------------------------------------------------------ */
/*  The production-bootstrap environment gate, proved.                 */
/*                                                                     */
/*  On Vercel, the only proven-safe production signal is an explicit     */
/*  VERCEL_ENV=production. VERCEL=1 with a missing or unknown           */
/*  VERCEL_ENV must refuse, even when NODE_ENV=production.             */
/*  None of these tests read or print a DATABASE_URL value.             */
/* ------------------------------------------------------------------ */

import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';

import {
  decideBootstrap,
  resolveBootstrapEnvironment,
  type BootstrapDecision,
} from './bootstrap-environment.ts';

function decision(env: Record<string, string | undefined>): BootstrapDecision {
  return decideBootstrap(env as {
    VERCEL_ENV?: string;
    NODE_ENV?: string;
    VERCEL?: string;
  });
}

describe('resolveBootstrapEnvironment', () => {
  it('on Vercel, never falls back to NODE_ENV', () => {
    assert.equal(
      resolveBootstrapEnvironment({ VERCEL: '1', NODE_ENV: 'production' }),
      'ambiguous',
    );
    assert.equal(
      resolveBootstrapEnvironment({ VERCEL: 'true', NODE_ENV: 'production' }),
      'ambiguous',
    );
  });

  it('on Vercel, accepts only a recognised positive VERCEL_ENV', () => {
    assert.equal(
      resolveBootstrapEnvironment({ VERCEL: '1', VERCEL_ENV: 'production' }),
      'production',
    );
    assert.equal(
      resolveBootstrapEnvironment({ VERCEL: '1', VERCEL_ENV: 'preview' }),
      'preview',
    );
    assert.equal(
      resolveBootstrapEnvironment({ VERCEL: '1', VERCEL_ENV: 'staging' }),
      'ambiguous',
    );
  });

  it('outside Vercel, falls back to NODE_ENV as before', () => {
    assert.equal(resolveBootstrapEnvironment({ NODE_ENV: 'production' }), 'production');
    assert.equal(resolveBootstrapEnvironment({ NODE_ENV: 'test' }), 'test');
    assert.equal(resolveBootstrapEnvironment({ NODE_ENV: 'development' }), 'development');
    assert.equal(resolveBootstrapEnvironment({}), 'development');
  });
});

describe('decideBootstrap', () => {
  it('allows Vercel production only when the environment is positively identified', () => {
    assert.equal(decision({ VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'production' }).action, 'run');
  });

  it('refuses Vercel execution when VERCEL_ENV is missing despite production NODE_ENV', () => {
    const result = decision({ VERCEL: '1', NODE_ENV: 'production' });
    assert.equal(result.action, 'refuse');
  });

  it('skips Vercel preview', () => {
    assert.equal(decision({ VERCEL: '1', VERCEL_ENV: 'preview', NODE_ENV: 'production' }).action, 'skip');
  });

  it('refuses Vercel development', () => {
    assert.equal(decision({ VERCEL: '1', VERCEL_ENV: 'development', NODE_ENV: 'production' }).action, 'refuse');
  });

  it('refuses an unknown Vercel environment', () => {
    assert.equal(decision({ VERCEL: '1', VERCEL_ENV: 'staging', NODE_ENV: 'production' }).action, 'refuse');
    assert.equal(decision({ VERCEL: '1', VERCEL_ENV: ' ', NODE_ENV: 'production' }).action, 'refuse');
  });

  it('preserves local development behaviour outside Vercel', () => {
    assert.equal(decision({ NODE_ENV: 'development' }).action, 'run');
    assert.equal(decision({}).action, 'run');
  });

  it('still refuses a test environment', () => {
    assert.equal(decision({ NODE_ENV: 'test' }).action, 'refuse');
  });

  it('never returns a secret value in a decision reason', () => {
    const cases: Array<Record<string, string | undefined>> = [
      { VERCEL: '1', NODE_ENV: 'production' },
      { VERCEL: '1', VERCEL_ENV: 'staging' },
      { VERCEL: '1', VERCEL_ENV: 'development' },
      { NODE_ENV: 'test' },
    ];
    for (const env of cases) {
      const result = decision(env);
      const text = result.action === 'run' ? '' : result.reason;
      assert.doesNotMatch(text, /postgres|DATABASE_URL|password|:\/\/|@/i);
    }
  });
});
