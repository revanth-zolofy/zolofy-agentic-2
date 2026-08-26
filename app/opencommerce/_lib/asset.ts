/* ------------------------------------------------------------------ */
/*  Merchant media assets — identity, typing, and limits.              */
/*                                                                     */
/*  Pure and dependency-free, so the same rules run in the browser      */
/*  (before an upload starts, to fail fast and locally) and on the      */
/*  server (where the decision actually binds). The browser copy is a   */
/*  courtesy; the server copy is the authority. Neither trusts the      */
/*  other, and both read from this file so they cannot drift.           */
/* ------------------------------------------------------------------ */

/** Vercel's serverless request-body ceiling is 4.5 MB; staying under it
 *  keeps the upload path identical locally and in production. */
export const MAX_ASSET_BYTES = 4 * 1024 * 1024;

/** What a browser can render and this origin can safely serve.
 *
 *  SVG is excluded deliberately, not by oversight: an SVG is a document
 *  that can carry script, and this origin also serves an admin-gated
 *  surface. A merchant logo is not worth a stored-XSS vector. */
export const ACCEPTED_ASSET_MIME = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
] as const;

export type AssetMime = (typeof ACCEPTED_ASSET_MIME)[number];

export function isAssetMime(value: unknown): value is AssetMime {
  return typeof value === 'string' && (ACCEPTED_ASSET_MIME as readonly string[]).includes(value);
}

/** The `accept` attribute for a file input, derived from the one list. */
export const ASSET_ACCEPT_ATTRIBUTE = ACCEPTED_ASSET_MIME.join(',');

export type StoredAssetSummary = {
  readonly asset_id: string;
  readonly merchant_id: string;
  readonly mime: AssetMime;
  readonly byte_length: number;
  readonly url: string;
  readonly created_at: string;
};

const ASSET_ID = /^sha256:[0-9a-f]{64}$/;

export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID.test(value);
}

/**
 * Where an asset is served from.
 *
 * Site-relative on purpose: the bytes are served by this application, so
 * the stored profile value stays correct across localhost, preview
 * deployments and production without a rewrite step. `normalizeMediaUrl`
 * already accepts a leading `/`, so an uploaded asset and a merchant's own
 * external URL travel through exactly the same validation.
 */
export function assetUrl(merchantId: string, assetId: string): string {
  return `/api/opencommerce/core/merchants/${encodeURIComponent(merchantId)}/assets/${encodeURIComponent(assetId)}`;
}

/**
 * Identify an image by its LEADING BYTES, never by its declared type.
 *
 * A `Content-Type` header and a file extension are both claims made by the
 * caller. The magic bytes are a property of the file itself, so this is
 * what decides whether something is stored — and what its recorded mime
 * becomes. A `.png` that is really an HTML document fails here rather than
 * being served back later from this origin with a type that makes a
 * browser execute it.
 */
export function detectAssetMime(bytes: Uint8Array): AssetMime | undefined {
  const at = (index: number): number => bytes[index] ?? -1;
  const matches = (offset: number, signature: readonly number[]): boolean =>
    signature.every((byte, index) => at(offset + index) === byte);

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  // JPEG: FF D8 FF
  if (matches(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  // GIF: "GIF87a" / "GIF89a"
  if (matches(0, [0x47, 0x49, 0x46, 0x38]) && (at(4) === 0x37 || at(4) === 0x39) && at(5) === 0x61) {
    return 'image/gif';
  }
  // RIFF container: "RIFF" .... "WEBP"
  if (matches(0, [0x52, 0x49, 0x46, 0x46]) && matches(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  // ISO-BMFF: "ftyp" at offset 4, brand "avif" / "avis" at offset 8
  if (matches(4, [0x66, 0x74, 0x79, 0x70])) {
    const brand = String.fromCharCode(at(8), at(9), at(10), at(11));
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return undefined;
}

export type AssetRejection = {
  readonly code: 'EMPTY' | 'TOO_LARGE' | 'UNSUPPORTED_TYPE';
  /** Written for a merchant, not for a log. */
  readonly message: string;
};

/**
 * The single validation both sides run. Returns the mime the bytes really
 * are, or the reason the file cannot be stored.
 */
export function inspectAssetBytes(
  bytes: Uint8Array,
): { readonly ok: true; readonly mime: AssetMime } | { readonly ok: false; readonly rejection: AssetRejection } {
  if (bytes.byteLength === 0) {
    return { ok: false, rejection: { code: 'EMPTY', message: 'That file is empty.' } };
  }
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    return {
      ok: false,
      rejection: {
        code: 'TOO_LARGE',
        message: `Images must be ${formatBytes(MAX_ASSET_BYTES)} or smaller. That one is ${formatBytes(bytes.byteLength)}.`,
      },
    };
  }
  const mime = detectAssetMime(bytes);
  if (mime === undefined) {
    return {
      ok: false,
      rejection: {
        code: 'UNSUPPORTED_TYPE',
        message: 'That does not look like a PNG, JPEG, WebP, AVIF or GIF image.',
      },
    };
  }
  return { ok: true, mime };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
