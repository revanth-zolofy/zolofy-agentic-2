/* ------------------------------------------------------------------ */
/*  Import a showcase merchant bundle into a database.                 */
/*                                                                     */
/*  Idempotent by construction, and the mechanism matters:             */
/*                                                                     */
/*    merchants  ON CONFLICT DO NOTHING  — the slug is the primary key,*/
/*                                          so the public URL is       */
/*                                          preserved by identity.     */
/*    assets     ON CONFLICT DO NOTHING  — content-addressed, so an    */
/*                                          id that already exists     */
/*                                          already holds these exact  */
/*                                          bytes. Re-writing is a     */
/*                                          no-op by definition.       */
/*    contract   ON CONFLICT DO NOTHING  — published contracts are     */
/*                                          immutable, and the table's */
/*                                          own UPDATE trigger would   */
/*                                          reject a rewrite anyway.   */
/*    draft      ON CONFLICT DO NOTHING  — an open draft that already  */
/*                                          exists is the merchant's   */
/*                                          work, not ours to clobber. */
/*    profile    upsert                   — presentation is explicitly */
/*                                          mutable and versionless;   */
/*                                          the bundle is the intended */
/*                                          state, so it wins.         */
/*                                                                     */
/*  Everything runs in ONE transaction. A half-imported merchant -- a  */
/*  profile pointing at asset rows that were never written -- would    */
/*  render a broken buyer surface, so the import either lands whole or */
/*  not at all.                                                        */
/* ------------------------------------------------------------------ */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createOpenCommerceDatabase,
  requiredServerEnvironment,
  type OpenCommerceSql,
  type OpenCommerceTransactionSql,
} from '../app/opencommerce/_server/database';
import { BUNDLE_VERSION, type ShowcaseBundle } from './export-showcase-merchant';

export type ImportOutcome = {
  readonly merchantCreated: boolean;
  readonly profileWritten: boolean;
  readonly contractInserted: boolean;
  readonly draftInserted: boolean;
  readonly assetsInserted: number;
  readonly assetsAlreadyPresent: number;
};

async function assertMigrated(sql: OpenCommerceSql): Promise<void> {
  const rows = await sql`
    SELECT to_regclass('public.opencommerce_merchant_assets') IS NOT NULL AS ready
  ` as unknown as { ready: boolean }[];
  if (rows[0]?.ready !== true) {
    throw new Error(
      'This database has no OpenCommerce schema. Run `npm run db:opencommerce:migrate` first.',
    );
  }
}

export async function importShowcaseBundle(
  sql: OpenCommerceSql,
  bundle: ShowcaseBundle,
  assetBytes: ReadonlyMap<string, Buffer>,
): Promise<ImportOutcome> {
  if (bundle.bundle_version !== BUNDLE_VERSION) {
    throw new Error(
      `Bundle version ${bundle.bundle_version} is not supported by this importer (expects ${BUNDLE_VERSION})`,
    );
  }

  const merchantId = bundle.merchant_id;

  return sql.begin(async (tx: OpenCommerceTransactionSql) => {
    const merchantRows = await tx`
      INSERT INTO opencommerce_merchants (merchant_id, created_at, updated_at)
      VALUES (${merchantId}, ${bundle.merchant.created_at}, ${bundle.merchant.updated_at})
      ON CONFLICT (merchant_id) DO NOTHING
      RETURNING merchant_id
    ` as unknown as unknown[];
    const merchantCreated = merchantRows.length > 0;

    /* Assets before the profile: the profile's image URLs point at these
     * rows, so writing it first would publish a reference to bytes that
     * do not exist yet. Inside one transaction nobody could observe that
     * ordering, but the ordering is the documentation. */
    let assetsInserted = 0;
    for (const asset of bundle.assets) {
      const buffer = assetBytes.get(asset.file);
      if (buffer === undefined) {
        throw new Error(`Bundle is incomplete: ${asset.file} is missing for asset ${asset.asset_id}`);
      }
      const digest = `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
      if (digest !== asset.asset_id) {
        throw new Error(
          `Asset file ${asset.file} does not hash to its declared id `
          + `(${asset.asset_id}); the bundle is corrupt`,
        );
      }
      if (buffer.byteLength !== asset.byte_length) {
        throw new Error(`Asset ${asset.asset_id} declares ${asset.byte_length} bytes but the file holds ${buffer.byteLength}`);
      }
      const inserted = await tx`
        INSERT INTO opencommerce_merchant_assets
          (merchant_id, asset_id, mime, byte_length, bytes)
        VALUES (${merchantId}, ${asset.asset_id}, ${asset.mime}, ${asset.byte_length}, ${buffer})
        ON CONFLICT (merchant_id, asset_id) DO NOTHING
        RETURNING asset_id
      ` as unknown as unknown[];
      if (inserted.length > 0) assetsInserted += 1;
    }

    let contractInserted = false;
    if (bundle.published_contract !== null) {
      const contract = bundle.published_contract;
      const rows = await tx`
        INSERT INTO opencommerce_contracts
          (merchant_id, contract_id, version, schema_version, status,
           contract_hash, document, created_at, updated_at)
        VALUES (
          ${merchantId}, ${contract.contract_id}, ${contract.version},
          ${contract.schema_version}, 'published', ${contract.contract_hash},
          ${tx.json(contract.document as never)}, ${contract.created_at}, ${contract.updated_at}
        )
        ON CONFLICT (merchant_id, contract_id, version) DO NOTHING
        RETURNING version
      ` as unknown as unknown[];
      contractInserted = rows.length > 0;
    }

    let profileWritten = false;
    if (bundle.profile !== null) {
      await tx`
        INSERT INTO opencommerce_merchant_profiles (merchant_id, document, revision)
        VALUES (${merchantId}, ${tx.json(bundle.profile.document as never)}, ${bundle.profile.revision})
        ON CONFLICT (merchant_id) DO UPDATE
          SET document = EXCLUDED.document,
              revision = EXCLUDED.revision,
              updated_at = now()
      `;
      profileWritten = true;
    }

    let draftInserted = false;
    if (bundle.open_draft !== null) {
      const draft = bundle.open_draft;
      /* Two ways this can already be satisfied: the same draft_id exists,
       * or a DIFFERENT open draft exists for the same contract lineage --
       * which the partial unique index forbids duplicating. Either way the
       * merchant already has an editing surface and we leave it alone. */
      const existingOpen = await tx`
        SELECT 1 FROM opencommerce_merchant_lab_drafts
        WHERE merchant_id = ${merchantId} AND contract_id = ${draft.contract_id} AND status = 'open'
      ` as unknown as unknown[];
      if (existingOpen.length === 0) {
        await tx`
          INSERT INTO opencommerce_merchant_lab_drafts
            (merchant_id, draft_id, contract_id, base_version, base_contract_hash,
             document, revision, status)
          VALUES (
            ${merchantId}, ${draft.draft_id}, ${draft.contract_id},
            ${draft.base_version}, ${draft.base_contract_hash},
            ${tx.json(draft.document as never)}, ${draft.revision}, 'open'
          )
          ON CONFLICT (merchant_id, draft_id) DO NOTHING
        `;
        draftInserted = true;
      }
    }

    return {
      merchantCreated,
      profileWritten,
      contractInserted,
      draftInserted,
      assetsInserted,
      assetsAlreadyPresent: bundle.assets.length - assetsInserted,
    };
  }) as unknown as ImportOutcome;
}

export async function readBundle(
  directory: string,
): Promise<{ bundle: ShowcaseBundle; assetBytes: Map<string, Buffer> }> {
  const bundle = JSON.parse(
    await readFile(join(directory, 'showcase.json'), 'utf8'),
  ) as ShowcaseBundle;
  const assetBytes = new Map<string, Buffer>();
  for (const asset of bundle.assets) {
    assetBytes.set(asset.file, await readFile(join(directory, asset.file)));
  }
  return { bundle, assetBytes };
}

async function main(): Promise<void> {
  const merchantId = process.argv[2] ?? 'aaliareef';
  const directory = join(process.cwd(), 'showcase', merchantId);

  const { bundle, assetBytes } = await readBundle(directory);
  const sql = createOpenCommerceDatabase(requiredServerEnvironment('DATABASE_URL'), { max: 1 });
  try {
    await assertMigrated(sql);
    const outcome = await importShowcaseBundle(sql, bundle, assetBytes);
    console.log(`Imported showcase merchant "${bundle.merchant_id}" from showcase/${merchantId}/`);
    console.log(`  merchant:           ${outcome.merchantCreated ? 'created' : 'already present'}`);
    console.log(`  profile:            ${outcome.profileWritten ? 'written' : 'none in bundle'}`);
    console.log(`  published contract: ${outcome.contractInserted ? 'inserted' : 'already present or none'}`);
    console.log(`  open draft:         ${outcome.draftInserted ? 'inserted' : 'already present or none'}`);
    console.log(`  assets:             ${outcome.assetsInserted} inserted, ${outcome.assetsAlreadyPresent} already present`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/* Run `main` only when this file IS the entry point.
 *
 * The obvious `import.meta.url.endsWith('<name>.ts')` is WRONG and was a
 * real bug here: a module's own URL still ends with its own filename when
 * something else imports it, so importing this file to reuse its types ran
 * its `main()` -- which connected to DATABASE_URL and rewrote the bundle
 * directory as a side effect of an unrelated command. Comparing against
 * argv[1] is what actually distinguishes "invoked" from "imported". */
function isEntryPoint(): boolean {
  const invoked = process.argv[1];
  if (invoked === undefined) return false;
  try {
    return resolve(invoked) === resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
