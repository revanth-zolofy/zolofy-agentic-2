/**
 * Test Resolution against a Merchant Lab draft.
 *
 * Deliberately NOT the same route as the published-contract Test
 * Resolution (`/quotes`): that route creates a real, persisted Quote
 * against whatever is currently published. This one creates nothing. It
 * compiles the draft the same way publishing would and calls Core's own
 * deterministic resolver directly, so a merchant can see the exact price
 * their edited rules would produce before those rules are commerce.
 *
 * Administrator-gated like every other Merchant Lab operation, but not
 * Idempotency-Key-gated: nothing is written, so there is nothing to
 * replay or double-apply.
 */

import { testResolveMerchantLabDraft } from '../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireAdminAuthorization,
  validateRawInputs,
} from '../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    requireAdminAuthorization(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Request body must be an object');
    }
    const draftId = body.draft_id;
    if (typeof draftId !== 'string' || draftId.length === 0) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'draft_id is required');
    }
    const inputs = validateRawInputs(body.inputs ?? {});
    const { result } = await testResolveMerchantLabDraft({ merchantId, draftId, inputs });
    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
