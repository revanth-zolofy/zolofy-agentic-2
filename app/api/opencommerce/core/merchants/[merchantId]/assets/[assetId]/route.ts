/**
 * Serve or delete one merchant media asset.
 *
 * GET is PUBLIC, and has to be: these bytes are a merchant's logo and
 * product photography, rendered on a buyer-facing page that has no login.
 * What protects them is not a password but the address -- an asset is
 * named by the SHA-256 of its own content, so a URL is unguessable and
 * says nothing about what else exists. Reads are also merchant-scoped, so
 * possessing a hash is still not enough to read it out of another
 * merchant's account.
 *
 * DELETE is admin-gated, like every other merchant-control mutation.
 *
 * Because an id IS the content, an asset can never change under its URL.
 * That makes `immutable` literally true rather than optimistic, which is
 * what lets this route be cached forever and keeps the buyer surface fast
 * without an image CDN in front of it.
 */

import { isAssetId } from '../../../../../../../opencommerce/_lib/asset';
import { assetStore } from '../../../../../../../opencommerce/_server/asset-storage';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  requireAdminAuthorization,
} from '../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

function assertAssetId(value: unknown): asserts value is string {
  if (!isAssetId(value)) {
    throw new CoreHttpError(400, 'INVALID_ASSET_ID', 'assetId is invalid');
  }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ merchantId: string; assetId: string }> },
): Promise<Response> {
  try {
    const { merchantId, assetId } = await context.params;
    assertMerchantId(merchantId);
    assertAssetId(assetId);

    const asset = await assetStore().read(merchantId, assetId);
    if (asset === null) {
      throw new CoreHttpError(404, 'ASSET_NOT_FOUND', 'That image is not available.');
    }

    return new Response(new Uint8Array(asset.bytes), {
      status: 200,
      headers: {
        'content-type': asset.mime,
        'content-length': String(asset.bytes.byteLength),
        /* Safe forever: the id is the hash of these exact bytes. */
        'cache-control': 'public, max-age=31536000, immutable',
        /* The mime came from the file's own magic bytes, so a browser must
         * not be permitted to reinterpret it as something executable. */
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return coreErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ merchantId: string; assetId: string }> },
): Promise<Response> {
  try {
    const { merchantId, assetId } = await context.params;
    assertMerchantId(merchantId);
    assertAssetId(assetId);
    requireAdminAuthorization(request);

    const removed = await assetStore().remove(merchantId, assetId);
    if (!removed) {
      throw new CoreHttpError(404, 'ASSET_NOT_FOUND', 'That image is not available.');
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
