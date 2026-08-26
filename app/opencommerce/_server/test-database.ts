/* ------------------------------------------------------------------ */
/*  Where the OpenCommerce Postgres tests are allowed to run.           */
/*                                                                     */
/*  Every Postgres test in this repo TRUNCATEs the whole OpenCommerce   */
/*  schema between cases. That is correct for a test database and       */
/*  catastrophic for the one a dev server is serving: it silently       */
/*  destroys seeded Merchant Lab / Walkthrough Inn demo state, which is */
/*  exactly what kept happening while both variables pointed at the     */
/*  same database.                                                     */
/*                                                                     */
/*  So the test database is resolved here, once, behind a hard guard:   */
/*  a test run either has its own database or it does not run at all.   */
/*  No test may read DATABASE_URL — that variable belongs to the dev    */
/*  server and to the seed scripts.                                     */
/* ------------------------------------------------------------------ */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEST_URL = 'OPENCOMMERCE_TEST_DATABASE_URL';

/**
 * `.env.test` is the test runner's OWN configuration, so it deliberately
 * wins over an ambient shell/OS variable of the same name.
 *
 * That inverts the usual "real environment beats dotfile" precedence, on
 * purpose: an ambient OPENCOMMERCE_TEST_DATABASE_URL left over from an
 * older setup (pointing at the dev database) is precisely the misconfig
 * this module exists to neutralise, and it is not something a developer
 * would think to unset before running the suite. CI, which sets the
 * variable deliberately and ships no `.env.test`, is unaffected.
 */
function fromEnvTestFile(): string | undefined {
  let raw: string;
  try {
    raw = readFileSync(join(process.cwd(), '.env.test'), 'utf8');
  } catch {
    return undefined; // no file: fall back to the ambient environment
  }
  for (const line of raw.split(/\r?\n/)) {
    const match = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match === null || match[1] !== TEST_URL) continue;
    const value = match[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value !== '') return value;
  }
  return undefined;
}

/** Host + port + database path, lowercased. Credentials and query
 *  parameters are deliberately excluded: connecting to the same database
 *  as a different user is still the same database. */
function identity(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}:${parsed.port}${parsed.pathname}`.toLowerCase();
  } catch {
    // Unparseable: compare the raw string rather than silently declaring
    // two URLs distinct because neither could be parsed.
    return url.trim().toLowerCase();
  }
}

/**
 * The database the OpenCommerce Postgres tests may destroy.
 *
 * Throws — rather than falling back to anything — when it is missing, or
 * when it names the same database as DATABASE_URL.
 *
 * Also REDIRECTS `process.env.DATABASE_URL` at the test database for the
 * rest of the process. That is not incidental tidying, it is the point:
 * the test files open their own connection for migrations and TRUNCATE,
 * but the code under test does not use it — `openCommerceDatabase()`
 * resolves DATABASE_URL itself, memoises it, and every application
 * function and route handler in the suite goes through that. Without this
 * line the suite truncates one database while the application it is
 * testing reads and writes another: the dev one. Redirecting here, at the
 * single point every Postgres test already calls, is what makes the
 * isolation total rather than partial.
 *
 * Safe because `openCommerceDatabase()` memoises lazily on first use, and
 * every caller of this function does so at module scope, before any test
 * body has run.
 */
export function requireTestDatabaseUrl(): string {
  const configured = fromEnvTestFile() ?? process.env[TEST_URL];
  if (configured === undefined || configured.trim() === '') {
    throw new Error(
      `${TEST_URL} is required. Set it in .env.test (see .env.example) to a database `
        + 'used ONLY by the test suite — these tests truncate every table they touch.',
    );
  }

  const development = process.env.DATABASE_URL;
  if (development !== undefined && development.trim() !== '') {
    if (identity(configured) === identity(development)) {
      throw new Error(
        `${TEST_URL} and DATABASE_URL name the same database (${identity(configured)}). `
          + 'The OpenCommerce tests truncate every table they touch and would destroy the '
          + 'data your dev server is serving. Point .env.test at a separate database '
          + '(e.g. opencommerce_autotest) and re-run.',
      );
    }
  }

  process.env.DATABASE_URL = configured;
  return configured;
}
