import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import type { OpenCommerceSql } from './database';

const migrationsDirectory = new URL('../../../db/migrations/', import.meta.url);
const MIGRATION_NAME = /^[0-9][0-9A-Za-z_-]*\.sql$/;

export async function applyOpenCommerceMigrations(sql: OpenCommerceSql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS opencommerce_schema_migrations (
      migration_name text PRIMARY KEY,
      checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;
  const names = (await readdir(migrationsDirectory))
    .filter((name) => MIGRATION_NAME.test(name))
    .sort((left, right) => left.localeCompare(right));
  if (names.length === 0) throw new Error('No checked-in OpenCommerce SQL migrations were found');

  for (const name of names) {
    const content = await readFile(new URL(name, migrationsDirectory), 'utf8');
    const checksum = createHash('sha256').update(content).digest('hex');
    await sql.begin(async (transaction) => {
      await transaction`SELECT pg_advisory_xact_lock(hashtextextended('opencommerce:migrations', 0))`;
      const applied = await transaction<{ readonly checksum: string }[]>`
        SELECT checksum
        FROM opencommerce_schema_migrations
        WHERE migration_name = ${name}
        FOR UPDATE
      `;
      if (applied[0] !== undefined) {
        if (applied[0].checksum !== checksum) {
          throw new Error(`Applied OpenCommerce migration ${name} has changed on disk`);
        }
        return;
      }
      await transaction.unsafe(content);
      await transaction`
        INSERT INTO opencommerce_schema_migrations (migration_name, checksum)
        VALUES (${name}, ${checksum})
      `;
    });
  }
}
