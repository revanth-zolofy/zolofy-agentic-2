/* ------------------------------------------------------------------ */
/*  Rate limiting for public, unauthenticated endpoints.                */
/*                                                                     */
/*  The Vibe turn endpoint has no accounts behind it and calls a        */
/*  language model on every request, so an unbounded caller costs real  */
/*  money. This is the smallest thing that is actually correct on a     */
/*  serverless deployment.                                              */
/*                                                                     */
/*  SERVERLESS CORRECTNESS. On Vercel each request may hit a different  */
/*  instance, so an in-process counter under-counts by however many     */
/*  instances are warm. When Upstash Redis is configured the counter is */
/*  shared and the limit is real. When it is not, this degrades to a    */
/*  per-instance best-effort limiter and SAYS SO in the server log at   */
/*  startup rather than quietly pretending to protect anything.         */
/*                                                                     */
/*  Fixed window, not sliding: the bucket key contains the window       */
/*  index, so keys expire on their own and there is no cleanup job and  */
/*  no unbounded set to trim. A caller can burst across a boundary at   */
/*  worst 2x the limit, which is the accepted trade for this much       */
/*  simplicity.                                                        */
/* ------------------------------------------------------------------ */

export type RateLimitRule = {
  /** Short name, used in the key and reported on refusal. */
  readonly name: string;
  readonly limit: number;
  readonly windowSeconds: number;
};

export type RateLimitStore = {
  /** Increment `key`, set its TTL on first write, return the new count. */
  increment(key: string, ttlSeconds: number): Promise<number>;
};

export type RateLimitDecision = {
  readonly allowed: boolean;
  /** Which rule refused, when refused. */
  readonly rule?: string;
  readonly retryAfterSeconds?: number;
};

/* ── stores ─────────────────────────────────────────────────────────── */

/**
 * Per-instance fallback. Correct for local development and a single
 * long-lived server; best-effort only on serverless.
 *
 * Bounded so a flood of distinct identities cannot grow it without limit:
 * once over capacity, expired entries are dropped and, failing that, the
 * map is cleared. Losing counters degrades toward allowing traffic, which
 * is the right failure direction for a buyer-facing surface.
 */
export function memoryRateLimitStore(
  now: () => number = Date.now,
  capacity = 10_000,
): RateLimitStore {
  const counters = new Map<string, { count: number; expiresAt: number }>();
  return {
    increment(key, ttlSeconds) {
      const currentTime = now();
      if (counters.size > capacity) {
        for (const [existing, entry] of counters) {
          if (entry.expiresAt <= currentTime) counters.delete(existing);
        }
        if (counters.size > capacity) counters.clear();
      }
      const found = counters.get(key);
      if (found === undefined || found.expiresAt <= currentTime) {
        counters.set(key, { count: 1, expiresAt: currentTime + ttlSeconds * 1000 });
        return Promise.resolve(1);
      }
      found.count += 1;
      return Promise.resolve(found.count);
    },
  };
}

/** Shared counter across every serverless instance. */
export function upstashRateLimitStore(url: string, token: string): RateLimitStore {
  return {
    async increment(key, ttlSeconds) {
      /* Pipelined so INCR and EXPIRE are one round trip. NX on EXPIRE means
       * the TTL is set once, when the window opens, and later increments in
       * the same window do not extend it. */
      const response = await fetch(`${url.replace(/\/+$/, '')}/pipeline`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify([
          ['INCR', key],
          ['EXPIRE', key, String(ttlSeconds), 'NX'],
        ]),
      });
      if (!response.ok) throw new Error(`Upstash returned ${response.status}`);
      const body = await response.json() as { result?: unknown }[];
      const count = body[0]?.result;
      if (typeof count !== 'number') throw new Error('Upstash returned an unexpected INCR result');
      return count;
    },
  };
}

let shared: RateLimitStore | undefined;
let warned = false;

/** The process-wide store, chosen once from the environment. */
export function rateLimitStore(): RateLimitStore {
  if (shared !== undefined) return shared;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url !== undefined && url !== '' && token !== undefined && token !== '') {
    shared = upstashRateLimitStore(url, token);
    return shared;
  }
  if (!warned) {
    warned = true;
    console.warn(
      '[opencommerce] UPSTASH_REDIS_REST_URL/TOKEN are not set. Public endpoint rate limiting '
      + 'is per-instance only and will under-count on a serverless deployment. Configure Upstash '
      + 'before exposing /api/opencommerce/vibe publicly.',
    );
  }
  shared = memoryRateLimitStore();
  return shared;
}

/* ── identity ───────────────────────────────────────────────────────── */

/**
 * A best-effort anonymous identifier.
 *
 * `x-forwarded-for` is set by Vercel's edge and its FIRST entry is the
 * client; later entries are proxies. It is client-controllable in a
 * self-hosted deployment behind no trusted proxy, which is why this is
 * defence against cost and accident, not against a determined attacker.
 * Everything without a usable header shares one bucket deliberately — an
 * unidentifiable flood should throttle itself, not get a free pass.
 */
export function anonymousIdentity(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded !== null && forwarded.trim() !== '') {
    const first = forwarded.split(',')[0]?.trim();
    if (first !== undefined && first !== '') return first.slice(0, 64);
  }
  const real = request.headers.get('x-real-ip');
  if (real !== null && real.trim() !== '') return real.trim().slice(0, 64);
  return 'unidentified';
}

/* ── the check ──────────────────────────────────────────────────────── */

export async function checkRateLimit(
  store: RateLimitStore,
  scope: string,
  identity: string,
  rules: readonly RateLimitRule[],
  now: () => number = Date.now,
): Promise<RateLimitDecision> {
  const seconds = Math.floor(now() / 1000);
  for (const rule of rules) {
    const windowIndex = Math.floor(seconds / rule.windowSeconds);
    const key = `ocrl:${scope}:${rule.name}:${identity}:${windowIndex}`;
    let count: number;
    try {
      count = await store.increment(key, rule.windowSeconds);
    } catch {
      /* A limiter that is down must not take the product down with it.
       * Failing open is the deliberate choice for a buyer-facing surface;
       * the alternative turns a Redis blip into a total outage. */
      continue;
    }
    if (count > rule.limit) {
      const elapsed = seconds - windowIndex * rule.windowSeconds;
      return {
        allowed: false,
        rule: rule.name,
        retryAfterSeconds: Math.max(1, rule.windowSeconds - elapsed),
      };
    }
  }
  return { allowed: true };
}

/* ── documented limits ──────────────────────────────────────────────── */

/**
 * Vibe conversational turns. Every one of these calls a language model, so
 * this is the expensive endpoint and the tighter budget.
 *
 * 8 per minute is well above a human typing thoughtfully (a turn takes
 * several seconds to come back) and well below what a script needs to run
 * up a bill. 80 per hour bounds a patient attacker who paces themselves
 * under the burst limit.
 */
export const VIBE_TURN_RULES: readonly RateLimitRule[] = [
  { name: 'burst', limit: 8, windowSeconds: 60 },
  { name: 'hourly', limit: 80, windowSeconds: 3600 },
];

/**
 * Requirement re-resolution after a refresh. No model call, one contract
 * read plus pure computation, so this is generous — it exists to bound
 * accidental loops, not cost.
 */
export const VIBE_RESOLVE_RULES: readonly RateLimitRule[] = [
  { name: 'burst', limit: 30, windowSeconds: 60 },
];
