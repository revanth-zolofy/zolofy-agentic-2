/**
 * Seed the demo subset of the Convex catalog.
 *
 * POST, administrator-authorized, and refused outright on a production
 * deployment unless that deployment explicitly opts in. See ./_guard.ts.
 *
 * This was previously an unauthenticated GET that wrote to the catalog.
 */
import { ConvexHttpClient } from 'convex/browser';
import { api } from '@/convex/_generated/api';

import { convexAdminKey, requireSeedAuthorization, seedErrorResponse } from '../../seed/_guard';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  try {
    requireSeedAuthorization(request);
    const adminKey = convexAdminKey();

    const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL;
    if (!convexUrl) {
      return Response.json(
        { success: false, error: { code: 'CONVEX_NOT_CONFIGURED', message: 'NEXT_PUBLIC_CONVEX_URL is not configured' } },
        { status: 503 },
      );
    }

    const client = new ConvexHttpClient(convexUrl);
    const result = await client.mutation(api.seedCatalog.seedDemoProducts, { adminKey });
    return Response.json({ success: true, result }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return seedErrorResponse(error);
  }
}

/** A seed is a write. Keeping GET around only to say so explicitly. */
export function GET(): Response {
  return Response.json(
    { success: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Seeding requires an authorized POST.' } },
    { status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } },
  );
}
