/**
 * Clock port — declared here, deliberately unused by deterministic core.
 *
 * Nothing in this package reads the clock. The future resolver (PR2) stays
 * pure and returns `ttl_seconds`; a quote factory receives an explicit `now`
 * and stamps `created_at` / `expires_at`. Time enters at the edge, once.
 */

export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}
