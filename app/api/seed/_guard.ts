/* ------------------------------------------------------------------ */
/*  Shared guard for the catalog seed routes.                          */
/*                                                                     */
/*  Both seed endpoints were unauthenticated `GET`s that wrote to the   */
/*  authoritative catalog. A `GET` that mutates is reachable by a link, */
/*  a prefetch or a crawler, so this closes two things at once: the     */
/*  missing authorization, and the fact that it was ever a GET.         */
/* ------------------------------------------------------------------ */

import { timingSafeEqual } from 'node:crypto';

export class SeedGuardError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'SeedGuardError';
    this.status = status;
    this.code = code;
  }
}

/** The key the Convex mutations themselves require. Server-only. */
export function convexAdminKey(): string {
  const key = process.env.CONVEX_ADMIN_KEY;
  if (key === undefined || key.trim() === '') {
    throw new SeedGuardError(
      503,
      'SEED_NOT_CONFIGURED',
      'CONVEX_ADMIN_KEY is not configured for this deployment.',
    );
  }
  return key;
}

function equals(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Seeding is an operator action, so it needs operator authorization and,
 * separately, an explicit acknowledgement that it is wanted in production.
 *
 * Two independent conditions, because they answer different questions:
 * `OC_CORE_ADMIN_PASSWORD` answers "is this caller an operator", and
 * `ALLOW_CATALOG_SEED` answers "should this deployment be seedable at
 * all". A production deployment that never sets the second can never be
 * seeded even by someone holding the first.
 */
export function requireSeedAuthorization(request: Request): void {
  const isProductionLike =
    process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

  if (isProductionLike && process.env.ALLOW_CATALOG_SEED !== 'true') {
    throw new SeedGuardError(
      403,
      'SEED_DISABLED',
      'Catalog seeding is disabled on this deployment. Set ALLOW_CATALOG_SEED=true to enable it.',
    );
  }

  const expected = process.env.OC_CORE_ADMIN_PASSWORD;
  if (expected === undefined || expected.trim() === '') {
    throw new SeedGuardError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'OC_CORE_ADMIN_PASSWORD is not configured for this deployment.',
    );
  }

  const authorization = request.headers.get('authorization');
  const supplied = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!equals(supplied, expected)) {
    throw new SeedGuardError(
      401,
      'ADMIN_AUTH_REQUIRED',
      'Valid administrator authorization is required to seed the catalog.',
    );
  }
}

export function seedErrorResponse(error: unknown): Response {
  if (error instanceof SeedGuardError) {
    return Response.json(
      { success: false, error: { code: error.code, message: error.message } },
      { status: error.status, headers: { 'cache-control': 'no-store' } },
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return Response.json(
    { success: false, error: { code: 'SEED_FAILED', message } },
    { status: 500, headers: { 'cache-control': 'no-store' } },
  );
}
