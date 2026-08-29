/**
 * The merchant's Business Profile — presentation and authoring metadata.
 *
 * Merchant-control operations, so both methods require the same server
 * administrator authorization every other merchant-control mutation in
 * this repo requires. Tenancy is enforced by scoping every query to the
 * `merchantId` route parameter, exactly like the draft routes beside this
 * one.
 *
 * Vertical and capability-pack fields shape onboarding/configuration only.
 * Nothing here touches a Contract, a hash or a publication gate. A profile
 * save takes effect immediately and does not create a Contract version:
 * changing a logo is not a commercial act. The one field with public
 * consequence is `vibe_enabled`, and it is a distribution decision, not a
 * commercial one — with no published Contract behind it, enabling Vibe
 * Shopping still exposes nothing.
 */

import {
  getOrCreateMerchantProfile,
  saveMerchantProfile,
} from '../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireAdminAuthorization,
  requireIdempotencyKey,
} from '../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    requireAdminAuthorization(request);
    return Response.json(await getOrCreateMerchantProfile(merchantId));
  } catch (error) {
    return coreErrorResponse(error);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    requireAdminAuthorization(request);
    requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Request body must be an object');
    }
    if (!isRecord(body.document)) {
      throw new CoreHttpError(400, 'INVALID_DOCUMENT', 'document must be an object');
    }
    /* The application layer re-parses and normalises: unknown keys are
     * dropped, every URL is re-checked for an allowed scheme, and the
     * stored document is the normalised one. What is saved is exactly what
     * will be rendered. */
    const saved = await saveMerchantProfile({ merchantId, document: body.document });
    return Response.json(saved);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
