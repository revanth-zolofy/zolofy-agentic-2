/**
 * Upload one merchant media asset.
 *
 * The body is the file itself, not multipart. A merchant uploads one image
 * at a time, so a container format that exists to carry several fields
 * would add a parser and a failure mode without buying anything.
 *
 * Deliberately does NOT go through `readJsonBody`: that helper caps bodies
 * at 256 KB, which is correct for a JSON document and far too small for an
 * image. Uploads get their own limit (`MAX_ASSET_BYTES`) enforced twice --
 * once on the declared length before reading, so an oversized body is
 * refused without being buffered, and once on the bytes actually received,
 * so a lying `Content-Length` gains nothing.
 *
 * The declared `Content-Type` is never trusted either. What the file IS
 * gets decided by its leading bytes, and that is what is stored and later
 * served back. See `detectAssetMime` in ../../../../../../opencommerce/_lib/asset.
 */

import {
  MAX_ASSET_BYTES,
  formatBytes,
  inspectAssetBytes,
} from '../../../../../../opencommerce/_lib/asset';
import { assetStore } from '../../../../../../opencommerce/_server/asset-storage';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  requireAdminAuthorization,
} from '../../../../../../opencommerce/_server/request-boundary';
import { ensureMerchantExists } from '../../../../../../opencommerce/_server/application';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    requireAdminAuthorization(request);

    /* Refuse an oversized upload before reading a single byte of it. */
    const declared = request.headers.get('content-length');
    if (declared !== null) {
      const length = Number(declared);
      if (Number.isFinite(length) && length > MAX_ASSET_BYTES) {
        void request.body?.cancel().catch(() => undefined);
        throw new CoreHttpError(
          413,
          'ASSET_TOO_LARGE',
          `Images must be ${formatBytes(MAX_ASSET_BYTES)} or smaller.`,
        );
      }
    }

    const bytes = new Uint8Array(await request.arrayBuffer());

    /* The same check the browser already ran, run again where it binds. */
    const inspected = inspectAssetBytes(bytes);
    if (!inspected.ok) {
      throw new CoreHttpError(
        inspected.rejection.code === 'TOO_LARGE' ? 413 : 415,
        `ASSET_${inspected.rejection.code}`,
        inspected.rejection.message,
      );
    }

    /* An asset belongs to a merchant, so the merchant row must exist before
     * one can be attached to it -- the same guarantee every other
     * merchant-scoped write in this codebase relies on. */
    await ensureMerchantExists(merchantId);

    const stored = await assetStore().put({ merchantId, mime: inspected.mime, bytes });
    return Response.json(stored, { status: 201 });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
