/**
 * Permanently delete ONE merchant and everything OpenCommerce holds for
 * them, in dependency order, inside a single transaction.
 *
 * Why this exists: removing a merchant used to mean either leaving their
 * rows in place forever or hand-writing DELETEs in the right order against
 * a schema with foreign keys and immutability triggers. Neither is a thing
 * a person should do at 11pm against a database that also holds real work.
 *
 * DELIBERATELY MERCHANT-AGNOSTIC. There is no default slug, no demo slug
 * and no special case: this is a generic administrative tool, not the
 * replacement for a seed script. If you find yourself adding a merchant
 * name to this file, that is the bug.
 *
 * IRREVERSIBLE. Guarded twice, on purpose:
 *
 *   npx tsx scripts/purge-merchant.ts <merchant-slug> --confirm
 *
 * Without `--confirm` it prints exactly what it WOULD delete and exits
 * without touching anything, which is the recommended first run.
 *
 * Required environment: DATABASE_URL.
 */

import { createOpenCommerceDatabase, requiredServerEnvironment } from '../app/opencommerce/_server/database';

/* Child tables first, parent last. `opencommerce_merchants` is referenced
 * by every other table here, so it can only go once nothing points at it. */
const TABLES = [
  'opencommerce_events',
  'opencommerce_executions',
  'opencommerce_mandates',
  'opencommerce_sessions',
  'opencommerce_quotes',
  'opencommerce_merchant_lab_drafts',
  'opencommerce_merchant_assets',
  'opencommerce_merchant_profiles',
  'opencommerce_contracts',
  'opencommerce_operations',
  'opencommerce_merchants',
] as const;

async function main(): Promise<void> {
  const [merchantId, ...flags] = process.argv.slice(2);
  if (merchantId === undefined || merchantId.trim() === '') {
    throw new Error('Usage: npx tsx scripts/purge-merchant.ts <merchant-slug> [--confirm]');
  }
  const confirmed = flags.includes('--confirm');

  const sql = createOpenCommerceDatabase(requiredServerEnvironment('DATABASE_URL'), { max: 1 });
  try {
    /* Count first, always -- both runs print the same inventory, so a dry
     * run and the real thing are directly comparable. */
    let total = 0;
    console.log(`merchant "${merchantId}":`);
    for (const table of TABLES) {
      let count = 0;
      try {
        const rows = await sql.unsafe<{ n: string }[]>(
          `SELECT count(*)::text AS n FROM ${table} WHERE merchant_id = $1`, [merchantId],
        );
        count = Number(rows[0]?.n ?? 0);
      } catch {
        console.log(`  ${table.padEnd(36)} (table not present)`);
        continue;
      }
      total += count;
      console.log(`  ${table.padEnd(36)} ${count}`);
    }

    if (total === 0) {
      console.log('\nNothing to delete.');
      return;
    }
    if (!confirmed) {
      console.log(`\n${total} row(s) would be deleted. Nothing was changed.`);
      console.log(`Re-run with --confirm to delete them permanently:`);
      console.log(`  npx tsx scripts/purge-merchant.ts ${merchantId} --confirm`);
      return;
    }

    /* One transaction: a partial purge would leave a merchant with orphaned
     * commerce, which is worse than either outcome. */
    await sql.begin(async (transaction) => {
      /* Operation receipts carry a row-level trigger that rejects UPDATE and
       * DELETE outright, which is exactly right for the runtime: a durable
       * idempotency receipt must never be rewritten to make a replayed
       * operation look new. It also makes a merchant genuinely undeletable
       * while any receipt of theirs survives, because every receipt has a
       * foreign key to the merchant row.
       *
       * So the guard is lifted here, narrowly and visibly: inside this one
       * transaction, and only for the deletion of one named merchant. DDL is
       * transactional in Postgres, so any failure below restores the trigger
       * along with everything else. This is the only place in the codebase
       * that touches it, and it is an administrative purge -- not a runtime
       * path anything can reach. */
      await transaction.unsafe(
        'ALTER TABLE opencommerce_operations DISABLE TRIGGER opencommerce_operations_immutable',
      );
      try {
        for (const table of TABLES) {
          try {
            await transaction.unsafe(`DELETE FROM ${table} WHERE merchant_id = $1`, [merchantId]);
          } catch (error) {
            /* A missing table is fine; anything else must abort the whole
             * transaction rather than be swallowed. */
            if (!/does not exist/i.test(error instanceof Error ? error.message : '')) throw error;
          }
        }
      } finally {
        await transaction.unsafe(
          'ALTER TABLE opencommerce_operations ENABLE TRIGGER opencommerce_operations_immutable',
        );
      }
    });
    console.log(`\nDeleted ${total} row(s). "${merchantId}" no longer exists.`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
