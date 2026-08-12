import { applyOpenCommerceMigrations } from '../app/opencommerce/_server/migrations';
import {
  createOpenCommerceDatabase,
  requiredServerEnvironment,
} from '../app/opencommerce/_server/database';

async function main(): Promise<void> {
  const sql = createOpenCommerceDatabase(requiredServerEnvironment('DATABASE_URL'), { max: 1 });
  try {
    await applyOpenCommerceMigrations(sql);
    console.log('OpenCommerce PostgreSQL migrations applied successfully.');
  } finally {
    await sql.end({ timeout: 5 });
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
