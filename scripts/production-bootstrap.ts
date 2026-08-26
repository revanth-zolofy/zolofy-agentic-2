/* ------------------------------------------------------------------ */
/*  Production bootstrap, run as part of the Vercel build.             */
/*                                                                     */
/*  WHY THIS RUNS HERE                                                  */
/*                                                                     */
/*  The production `DATABASE_URL` is a Vercel *Sensitive* variable. By  */
/*  design nobody can read it back -- not the dashboard, not the CLI,   */
/*  not an operator. That is the correct posture for a database         */
/*  credential, and it means migrations cannot be run from a laptop     */
/*  without first weakening it.                                         */
/*                                                                     */
/*  A build already runs inside the environment that holds the value.   */
/*  So the migration runs there, using the injected credential, and the */
/*  secret is never revealed to anyone in order to deploy.              */
/*                                                                     */
/*  TWO DIFFERENT OPERATIONS, DELIBERATELY TREATED DIFFERENTLY           */
/*                                                                     */
/*    Migrations   run every build. They are idempotent, checksummed    */
/*                 and advisory-locked, so repeating them is a no-op    */
/*                 and concurrent builds cannot race.                   */
/*                                                                     */
/*    Showcase     runs ONLY when the merchant is absent. This is a     */
/*    import       bootstrap, not a sync: the Business Profile is       */
/*                 mutable and upserted by the importer, so running it  */
/*                 unconditionally would silently revert any edit the   */
/*                 merchant made in production on the next deploy.      */
/*                                                                     */
/*  Fails the build on error rather than deploying against a database   */
/*  whose shape is unknown.                                             */
/* ------------------------------------------------------------------ */

import { join } from 'node:path';

import { applyOpenCommerceMigrations } from '../app/opencommerce/_server/migrations';
import { createOpenCommerceDatabase } from '../app/opencommerce/_server/database';
import { importShowcaseBundle, readBundle } from './import-showcase-merchant';

const SHOWCASE_SLUG = process.env.SHOWCASE_BOOTSTRAP_SLUG ?? 'aaliareef';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;

  /* A preview build, or a local `next build`, has no production database
   * and must not fail because of it. Only skip -- never invent a target. */
  if (databaseUrl === undefined || databaseUrl.trim() === '') {
    console.log('[bootstrap] DATABASE_URL not present; skipping migrations and showcase import.');
    return;
  }

  const sql = createOpenCommerceDatabase(databaseUrl, { max: 1 });
  try {
    console.log('[bootstrap] applying OpenCommerce migrations…');
    await applyOpenCommerceMigrations(sql);
    console.log('[bootstrap] migrations applied.');

    const existing = await sql`
      SELECT 1 FROM opencommerce_merchants WHERE merchant_id = ${SHOWCASE_SLUG}
    ` as unknown as unknown[];

    if (existing.length > 0) {
      console.log(`[bootstrap] merchant "${SHOWCASE_SLUG}" already present; leaving it untouched.`);
      return;
    }

    console.log(`[bootstrap] merchant "${SHOWCASE_SLUG}" absent; importing showcase bundle…`);
    const { bundle, assetBytes } = await readBundle(
      join(process.cwd(), 'showcase', SHOWCASE_SLUG),
    );
    const outcome = await importShowcaseBundle(sql, bundle, assetBytes);
    console.log(
      `[bootstrap] imported: contract ${outcome.contractInserted ? 'inserted' : 'present'}, `
      + `draft ${outcome.draftInserted ? 'inserted' : 'present'}, `
      + `${outcome.assetsInserted} assets.`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

void main().catch((error: unknown) => {
  console.error('[bootstrap] FAILED:', error instanceof Error ? error.message : String(error));
  /* Fail the build. Deploying an app against a database whose schema was
   * not established is worse than not deploying. */
  process.exitCode = 1;
});
