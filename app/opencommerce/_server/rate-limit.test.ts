/**
 * Public-endpoint rate limiting.
 *
 * Deterministic: the store and the clock are both injected, so nothing here
 * sleeps or depends on wall time.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  VIBE_TURN_RULES,
  anonymousIdentity,
  checkRateLimit,
  memoryRateLimitStore,
  type RateLimitStore,
} from './rate-limit';

/** Aligned to an exact hour so a test spanning many minutes stays inside
 *  one fixed window. Crossing a boundary resets the counter by design —
 *  that is the documented "at worst 2x the limit" trade, not a bug — so a
 *  test of sustained-rate behaviour must not straddle one by accident. */
const HOUR_ALIGNED_MS = 488_889 * 3600 * 1000;

function fakeClock(startMs = HOUR_ALIGNED_MS) {
  let current = startMs;
  return {
    now: () => current,
    advanceSeconds(seconds: number) { current += seconds * 1000; },
  };
}

describe('Rate limiting public endpoints', () => {
  it('lets normal conversational traffic through untouched', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    // A person typing thoughtfully: a handful of turns, paced apart.
    for (let turn = 0; turn < 6; turn += 1) {
      const decision = await checkRateLimit(store, 'vibe:turn', '203.0.113.7', VIBE_TURN_RULES, clock.now);
      assert.equal(decision.allowed, true, `turn ${turn} should be allowed`);
      clock.advanceSeconds(6);
    }
  });

  it('refuses once the burst limit is exceeded, and says how long to wait', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    const burst = VIBE_TURN_RULES[0]!;

    for (let request = 0; request < burst.limit; request += 1) {
      const decision = await checkRateLimit(store, 'vibe:turn', '198.51.100.4', VIBE_TURN_RULES, clock.now);
      assert.equal(decision.allowed, true);
    }
    const refused = await checkRateLimit(store, 'vibe:turn', '198.51.100.4', VIBE_TURN_RULES, clock.now);
    assert.equal(refused.allowed, false);
    assert.equal(refused.rule, 'burst');
    assert.ok((refused.retryAfterSeconds ?? 0) > 0);
    assert.ok((refused.retryAfterSeconds ?? 0) <= burst.windowSeconds);
  });

  it('recovers after the window passes', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    const burst = VIBE_TURN_RULES[0]!;
    for (let request = 0; request <= burst.limit; request += 1) {
      await checkRateLimit(store, 'vibe:turn', '198.51.100.9', VIBE_TURN_RULES, clock.now);
    }
    assert.equal(
      (await checkRateLimit(store, 'vibe:turn', '198.51.100.9', VIBE_TURN_RULES, clock.now)).allowed,
      false,
    );
    clock.advanceSeconds(burst.windowSeconds + 1);
    assert.equal(
      (await checkRateLimit(store, 'vibe:turn', '198.51.100.9', VIBE_TURN_RULES, clock.now)).allowed,
      true,
    );
  });

  it('still catches a patient caller pacing under the burst limit', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    const hourly = VIBE_TURN_RULES[1]!;
    let refusedAt: number | null = null;
    // One request every 30s never trips the per-minute rule.
    for (let request = 0; request < hourly.limit + 5; request += 1) {
      const decision = await checkRateLimit(store, 'vibe:turn', '198.51.100.22', VIBE_TURN_RULES, clock.now);
      if (!decision.allowed) {
        assert.equal(decision.rule, 'hourly');
        refusedAt = request;
        break;
      }
      clock.advanceSeconds(30);
    }
    assert.notEqual(refusedAt, null, 'the hourly rule must eventually refuse a paced caller');
  });

  it('keeps callers, merchants-scopes and endpoints in separate buckets', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now);
    const burst = VIBE_TURN_RULES[0]!;
    for (let request = 0; request <= burst.limit; request += 1) {
      await checkRateLimit(store, 'vibe:turn', 'caller-a', VIBE_TURN_RULES, clock.now);
    }
    assert.equal(
      (await checkRateLimit(store, 'vibe:turn', 'caller-a', VIBE_TURN_RULES, clock.now)).allowed, false);
    // A different caller is unaffected...
    assert.equal(
      (await checkRateLimit(store, 'vibe:turn', 'caller-b', VIBE_TURN_RULES, clock.now)).allowed, true);
    // ...and so is a different endpoint scope for the same caller.
    assert.equal(
      (await checkRateLimit(store, 'vibe:resolve', 'caller-a', VIBE_TURN_RULES, clock.now)).allowed, true);
  });

  it('fails OPEN when the store is unavailable, rather than taking the surface down', async () => {
    const broken: RateLimitStore = {
      increment: () => Promise.reject(new Error('redis unreachable')),
    };
    const decision = await checkRateLimit(broken, 'vibe:turn', '203.0.113.1', VIBE_TURN_RULES);
    assert.equal(decision.allowed, true);
  });

  it('does not grow without bound when flooded with distinct identities', async () => {
    const clock = fakeClock();
    const store = memoryRateLimitStore(clock.now, 50);
    for (let request = 0; request < 500; request += 1) {
      await checkRateLimit(store, 'vibe:turn', `flood-${request}`, VIBE_TURN_RULES, clock.now);
    }
    // Nothing to assert beyond "it completed and stayed usable" — the
    // capacity guard is about memory, not about counting.
    assert.equal(
      (await checkRateLimit(store, 'vibe:turn', 'after-flood', VIBE_TURN_RULES, clock.now)).allowed,
      true,
    );
  });
});

describe('Identifying an anonymous caller', () => {
  const withHeaders = (headers: Record<string, string>) =>
    new Request('http://test/api', { headers });

  it('uses the client hop of x-forwarded-for, not a proxy', () => {
    assert.equal(
      anonymousIdentity(withHeaders({ 'x-forwarded-for': '203.0.113.5, 70.41.3.18, 150.172.238.178' })),
      '203.0.113.5',
    );
  });

  it('falls back to x-real-ip', () => {
    assert.equal(anonymousIdentity(withHeaders({ 'x-real-ip': '198.51.100.2' })), '198.51.100.2');
  });

  it('puts unidentifiable callers in one shared bucket rather than exempting them', () => {
    assert.equal(anonymousIdentity(withHeaders({})), 'unidentified');
  });

  it('bounds the identifier so a header cannot be used to blow up keys', () => {
    const identity = anonymousIdentity(withHeaders({ 'x-forwarded-for': 'a'.repeat(5000) }));
    assert.ok(identity.length <= 64);
  });
});
