/* ------------------------------------------------------------------ */
/*  WHERE MERCHANT MEDIA BYTES LIVE.                                    */
/*                                                                     */
/*  One interface, two drivers, and the choice made in one place.       */
/*                                                                     */
/*  This repository has no binary storage of its own: everything        */
/*  durable goes through Postgres. So the default driver keeps bytes in */
/*  Postgres too, which means uploads work on a fresh clone with no     */
/*  provisioning, no vendor account and no extra environment variable.  */
/*  That is the right default for correctness, and the wrong one at     */
/*  scale -- image bytes in a transactional database do not belong      */
/*  there once there are many of them.                                  */
/*                                                                     */
/*  Hence the seam. Metadata (id, mime, length, owner) always lives in  */
/*  `opencommerce_merchant_assets`; only the BYTES move. Swapping to a  */
/*  CDN store is implementing `AssetStore` in this file and changing    */
/*  what `assetStore()` returns -- no migration, no schema change, no   */
/*  edit to any route, component or stored profile URL, because assets  */
/*  are addressed by content hash rather than by location.              */
/* ------------------------------------------------------------------ */

import { createHash } from 'node:crypto';

import {
  MAX_ASSET_BYTES,
  isAssetMime,
  type AssetMime,
  type StoredAssetSummary,
} from '../_lib/asset';
import { assetUrl } from '../_lib/asset';
import { openCommerceDatabase } from './database';
import { CoreHttpError } from './request-boundary';

/** `sha256:<hex>` over the exact bytes. Identity is content, not name. */
export function assetIdFor(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export type AssetBytes = {
  readonly mime: AssetMime;
  readonly bytes: Uint8Array;
};

export interface AssetStore {
  /** Idempotent by construction: the same bytes yield the same id, and
   *  storing them twice is a no-op that returns the existing asset. */
  put(input: {
    readonly merchantId: string;
    readonly mime: AssetMime;
    readonly bytes: Uint8Array;
  }): Promise<StoredAssetSummary>;

  /** The bytes to serve, or null. Always merchant-scoped: a hash alone is
   *  never sufficient to read another merchant's asset. */
  read(merchantId: string, assetId: string): Promise<AssetBytes | null>;

  /** Metadata without the bytes, for existence checks and listings. */
  head(merchantId: string, assetId: string): Promise<StoredAssetSummary | null>;

  remove(merchantId: string, assetId: string): Promise<boolean>;
}

/* ── the Postgres driver (default) ──────────────────────────────────── */

type AssetRow = {
  readonly merchant_id: string;
  readonly asset_id: string;
  readonly mime: string;
  readonly byte_length: number;
  readonly created_at: Date | string;
};

function summaryFromRow(row: AssetRow): StoredAssetSummary {
  if (!isAssetMime(row.mime)) {
    /* A row whose mime is outside the allow-list cannot be served: the
     * database CHECK makes this unreachable, and if it ever became
     * reachable, serving an unknown type from this origin is exactly the
     * outcome the allow-list exists to prevent. */
    throw new CoreHttpError(500, 'ASSET_CORRUPT', 'Stored asset has an unsupported media type');
  }
  return {
    asset_id: row.asset_id,
    merchant_id: row.merchant_id,
    mime: row.mime,
    byte_length: row.byte_length,
    url: assetUrl(row.merchant_id, row.asset_id),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export function postgresAssetStore(): AssetStore {
  const sql = openCommerceDatabase();
  return {
    async put({ merchantId, mime, bytes }) {
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_ASSET_BYTES) {
        throw new CoreHttpError(413, 'ASSET_TOO_LARGE', 'Asset exceeds the permitted size');
      }
      const assetId = assetIdFor(bytes);
      await sql`
        INSERT INTO opencommerce_merchant_assets (merchant_id, asset_id, mime, byte_length, bytes)
        VALUES (${merchantId}, ${assetId}, ${mime}, ${bytes.byteLength}, ${Buffer.from(bytes)})
        ON CONFLICT (merchant_id, asset_id) DO NOTHING
      `;
      const stored = await this.head(merchantId, assetId);
      if (stored === null) {
        throw new CoreHttpError(500, 'ASSET_STORE_FAILED', 'Asset could not be stored');
      }
      return stored;
    },

    async read(merchantId, assetId) {
      const rows = await sql<{ mime: string; bytes: Buffer }[]>`
        SELECT mime, bytes
        FROM opencommerce_merchant_assets
        WHERE merchant_id = ${merchantId} AND asset_id = ${assetId}
        LIMIT 1
      `;
      const row = rows[0];
      if (row === undefined || row.bytes === null) return null;
      if (!isAssetMime(row.mime)) {
        throw new CoreHttpError(500, 'ASSET_CORRUPT', 'Stored asset has an unsupported media type');
      }
      return { mime: row.mime, bytes: new Uint8Array(row.bytes) };
    },

    async head(merchantId, assetId) {
      const rows = await sql<AssetRow[]>`
        SELECT merchant_id, asset_id, mime, byte_length, created_at
        FROM opencommerce_merchant_assets
        WHERE merchant_id = ${merchantId} AND asset_id = ${assetId}
        LIMIT 1
      `;
      return rows[0] === undefined ? null : summaryFromRow(rows[0]);
    },

    async remove(merchantId, assetId) {
      const rows = await sql<{ asset_id: string }[]>`
        DELETE FROM opencommerce_merchant_assets
        WHERE merchant_id = ${merchantId} AND asset_id = ${assetId}
        RETURNING asset_id
      `;
      return rows.length > 0;
    },
  };
}

/* ── the external driver (not built) ────────────────────────────────── */

/**
 * Placeholder for a CDN-backed driver (Vercel Blob or equivalent).
 *
 * Deliberately NOT a silently-degrading implementation. If configuration
 * selects a driver this build cannot provide, the honest outcome is a
 * refusal that names what is missing -- not a quiet fallback to Postgres,
 * which would put bytes somewhere the operator explicitly asked them not
 * to be and hide that fact until the database grew.
 *
 * Implementing it means: upload the bytes, then INSERT the same metadata
 * row with `bytes = NULL` and `external_url` set. `read()` is then never
 * called for those assets, because the serving route redirects to
 * `external_url` when one is present. Nothing else in the system changes:
 * profiles store the same content-addressed `/assets/<id>` URL either way.
 */
export function externalAssetStore(): AssetStore {
  throw new CoreHttpError(
    501,
    'ASSET_STORE_UNAVAILABLE',
    'OC_ASSET_STORE names an external asset store, but this build only implements the Postgres driver.',
  );
}

/**
 * The driver in force.
 *
 * Postgres unless `OC_ASSET_STORE` says otherwise, so the default path
 * requires no configuration at all.
 */
export function assetStore(): AssetStore {
  const configured = (process.env.OC_ASSET_STORE ?? 'postgres').trim().toLowerCase();
  if (configured === '' || configured === 'postgres') return postgresAssetStore();
  return externalAssetStore();
}
