/* ------------------------------------------------------------------ */
/*  Export one merchant's COMMERCE DEFINITION to a portable bundle.     */
/*                                                                     */
/*  This exists so the showcase merchant survives the move to a fresh   */
/*  production database without carrying a test database's transaction  */
/*  history with it.                                                    */
/*                                                                     */
/*  THE LINE THIS SCRIPT DRAWS, and why it is drawn here:               */
/*                                                                     */
/*    DEFINITION  — who the merchant is, what they sell, what it costs, */
/*                  which rules apply, and how it is presented. Stable, */
/*                  authored, and the whole point of the showcase.      */
/*                  EXPORTED.                                           */
/*                                                                     */
/*    TRANSACTION — Sessions, Quotes, authorization grants, Mandates,   */
/*                  Executions, Commerce Trace events, idempotency      */
/*                  receipts. Evidence of things that happened to a     */
/*                  test database, at times that already passed, some   */
/*                  of it carrying secret digests. NEVER EXPORTED, and  */
/*                  there is deliberately no flag to include it.        */
/*                                                                     */
/*  A production Commerce Trace should begin empty. Importing test      */
/*  evidence into it would make the ledger lie about what this business */
/*  has actually done.                                                  */
/* ------------------------------------------------------------------ */

import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createOpenCommerceDatabase,
  requiredServerEnvironment,
  type OpenCommerceSql,
} from '../app/opencommerce/_server/database';

export const BUNDLE_VERSION = 1;

/** Extensions for the mime types the asset store accepts. */
const MIME_EXTENSION: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
};

/* An asset id appears in a document either bare (`sha256:<hex>`) or
 * percent-encoded inside a URL (`sha256%3A<hex>`). Both are collected;
 * a contract hash matches this shape too, which is why every candidate is
 * intersected with the rows that actually exist in the asset table before
 * anything is called referenced. */
const ASSET_REFERENCE = /sha256(?::|%3A)([0-9a-f]{64})/gi;

export function collectAssetReferences(documents: readonly unknown[]): Set<string> {
  const found = new Set<string>();
  for (const document of documents) {
    if (document === undefined || document === null) continue;
    const text = JSON.stringify(document);
    for (const match of text.matchAll(ASSET_REFERENCE)) {
      found.add(`sha256:${match[1]!.toLowerCase()}`);
    }
  }
  return found;
}

export type ShowcaseBundle = {
  readonly bundle_version: number;
  readonly merchant_id: string;
  readonly exported_at: string;
  readonly merchant: { readonly created_at: string; readonly updated_at: string };
  readonly profile: {
    readonly document: Record<string, unknown>;
    readonly revision: number;
  } | null;
  readonly published_contract: {
    readonly contract_id: string;
    readonly version: number;
    readonly schema_version: string;
    readonly contract_hash: string;
    readonly document: Record<string, unknown>;
    readonly created_at: string;
    readonly updated_at: string | null;
  } | null;
  readonly open_draft: {
    readonly draft_id: string;
    readonly contract_id: string;
    readonly base_version: number | null;
    readonly base_contract_hash: string | null;
    readonly document: Record<string, unknown>;
    readonly revision: number;
  } | null;
  readonly assets: readonly {
    readonly asset_id: string;
    readonly mime: string;
    readonly byte_length: number;
    /** Relative to the bundle directory. Bytes live beside the manifest. */
    readonly file: string;
  }[];
};

type Row = Record<string, unknown>;

export async function buildShowcaseBundle(
  sql: OpenCommerceSql,
  merchantId: string,
  options: { readonly allAssets?: boolean } = {},
): Promise<{ bundle: ShowcaseBundle; bytes: Map<string, Buffer>; skippedAssets: number }> {
  const merchants = await sql`
    SELECT created_at, updated_at FROM opencommerce_merchants WHERE merchant_id = ${merchantId}
  ` as unknown as Row[];
  if (merchants[0] === undefined) {
    throw new Error(`Merchant "${merchantId}" was not found in this database`);
  }

  const profiles = await sql`
    SELECT document, revision FROM opencommerce_merchant_profiles WHERE merchant_id = ${merchantId}
  ` as unknown as Row[];

  /* Only the PUBLISHED contract. Archived versions are the authoring
   * history of a test database: nothing reads them at runtime, the
   * resolver never sees them, and carrying them forward would import a
   * version timeline this business did not live through in production. */
  const contracts = await sql`
    SELECT contract_id, version, schema_version, contract_hash, document, created_at, updated_at
    FROM opencommerce_contracts
    WHERE merchant_id = ${merchantId} AND status = 'published'
  ` as unknown as Row[];

  /* Only the OPEN draft, for the same reason: a published draft row is a
   * record of an edit session, not an editing surface. Merchant Lab needs
   * exactly one open draft, and will create one itself if none arrives. */
  const drafts = await sql`
    SELECT draft_id, contract_id, base_version, base_contract_hash, document, revision
    FROM opencommerce_merchant_lab_drafts
    WHERE merchant_id = ${merchantId} AND status = 'open'
  ` as unknown as Row[];

  const allAssetRows = await sql`
    SELECT asset_id, mime, byte_length, bytes, external_url
    FROM opencommerce_merchant_assets
    WHERE merchant_id = ${merchantId}
    ORDER BY created_at
  ` as unknown as Row[];

  /* Which assets are actually pointed at by something that gets exported.
   * Orphans left behind by testing are dropped by default -- they are
   * bytes nothing renders, and production has no reason to inherit them. */
  const referenced = collectAssetReferences([
    profiles[0]?.document,
    contracts[0]?.document,
    drafts[0]?.document,
  ]);

  const keep = options.allAssets === true
    ? allAssetRows
    : allAssetRows.filter((row) => referenced.has(String(row.asset_id)));

  const bytes = new Map<string, Buffer>();
  const assets: ShowcaseBundle['assets'][number][] = [];
  for (const row of keep) {
    const assetId = String(row.asset_id);
    if (row.bytes === null || row.bytes === undefined) {
      throw new Error(
        `Asset ${assetId} has no stored bytes (external_url=${String(row.external_url)}). `
        + 'Exporting an externally-stored asset is not supported yet.',
      );
    }
    const buffer = Buffer.from(row.bytes as Uint8Array);
    /* The id IS the hash of the content, so this is a real integrity check
     * of what came out of the database, not a formality. */
    const digest = `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
    if (digest !== assetId) {
      throw new Error(`Asset ${assetId} does not match the hash of its own bytes (${digest})`);
    }
    const extension = MIME_EXTENSION[String(row.mime)] ?? 'bin';
    const file = `assets/${assetId.slice('sha256:'.length)}.${extension}`;
    bytes.set(file, buffer);
    assets.push({
      asset_id: assetId,
      mime: String(row.mime),
      byte_length: Number(row.byte_length),
      file,
    });
  }

  const merchant = merchants[0]!;
  const profile = profiles[0];
  const contract = contracts[0];
  const draft = drafts[0];

  const bundle: ShowcaseBundle = {
    bundle_version: BUNDLE_VERSION,
    merchant_id: merchantId,
    exported_at: new Date().toISOString(),
    merchant: {
      created_at: new Date(merchant.created_at as string).toISOString(),
      updated_at: new Date(merchant.updated_at as string).toISOString(),
    },
    profile: profile === undefined ? null : {
      document: profile.document as Record<string, unknown>,
      revision: Number(profile.revision),
    },
    published_contract: contract === undefined ? null : {
      contract_id: String(contract.contract_id),
      version: Number(contract.version),
      schema_version: String(contract.schema_version),
      contract_hash: String(contract.contract_hash),
      document: contract.document as Record<string, unknown>,
      created_at: new Date(contract.created_at as string).toISOString(),
      updated_at: contract.updated_at === null
        ? null
        : new Date(contract.updated_at as string).toISOString(),
    },
    open_draft: draft === undefined ? null : {
      draft_id: String(draft.draft_id),
      contract_id: String(draft.contract_id),
      base_version: draft.base_version === null ? null : Number(draft.base_version),
      base_contract_hash: draft.base_contract_hash === null
        ? null
        : String(draft.base_contract_hash),
      document: draft.document as Record<string, unknown>,
      revision: Number(draft.revision),
    },
    assets,
  };

  return { bundle, bytes, skippedAssets: allAssetRows.length - keep.length };
}

/* ── the one thing this file must never do ─────────────────────────────
 *
 * A bundle is committed to the repository. Anything secret that reaches
 * it is published. Nothing above selects a credential column -- there are
 * none in the tables it reads -- but "nothing selects one today" is a fact
 * about the current schema, not a guarantee about the next one. This check
 * fails the export instead of trusting that. */
const FORBIDDEN_KEY = /(password|secret|token|credential|api[_-]?key|private[_-]?key|database_url|grant_digest|authorization_grant)/i;

export function assertNoCredentials(bundle: ShowcaseBundle): void {
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => walk(entry, `${path}[${index}]`));
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_KEY.test(key)) {
        throw new Error(`Refusing to export: bundle contains a credential-shaped key at ${path}.${key}`);
      }
      walk(entry, `${path}.${key}`);
    }
  };
  walk(bundle.profile?.document, 'profile');
  walk(bundle.published_contract?.document, 'published_contract');
  walk(bundle.open_draft?.document, 'open_draft');
}

async function main(): Promise<void> {
  const merchantId = process.argv[2] ?? 'aaliareef';
  const allAssets = process.argv.includes('--all-assets');
  const outputRoot = join(process.cwd(), 'showcase', merchantId);

  const sql = createOpenCommerceDatabase(requiredServerEnvironment('DATABASE_URL'), { max: 1 });
  try {
    const { bundle, bytes, skippedAssets } = await buildShowcaseBundle(sql, merchantId, { allAssets });
    assertNoCredentials(bundle);

    await rm(outputRoot, { recursive: true, force: true });
    await mkdir(join(outputRoot, 'assets'), { recursive: true });
    for (const [file, buffer] of bytes) {
      await writeFile(join(outputRoot, file), buffer);
    }
    await writeFile(
      join(outputRoot, 'showcase.json'),
      `${JSON.stringify(bundle, null, 2)}\n`,
      'utf8',
    );

    const totalBytes = [...bytes.values()].reduce((sum, b) => sum + b.byteLength, 0);
    console.log(`Exported showcase merchant "${merchantId}" to showcase/${merchantId}/`);
    console.log(`  profile:            ${bundle.profile === null ? 'none' : `revision ${bundle.profile.revision}`}`);
    console.log(`  published contract: ${bundle.published_contract === null ? 'none' : `v${bundle.published_contract.version} ${bundle.published_contract.contract_hash}`}`);
    console.log(`  open draft:         ${bundle.open_draft === null ? 'none' : `${bundle.open_draft.draft_id} (revision ${bundle.open_draft.revision})`}`);
    console.log(`  assets:             ${bundle.assets.length} kept, ${skippedAssets} unreferenced and skipped, ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
    console.log('  excluded entirely:  sessions, quotes, mandates, executions, trace events, idempotency receipts');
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
