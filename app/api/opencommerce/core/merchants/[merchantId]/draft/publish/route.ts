/**
 * Publish a Merchant Lab draft as the next Contract version.
 *
 * Administrator-gated and Idempotency-Key-gated like every other
 * commercially consequential mutation in this repo: this is the one
 * operation where a draft's content actually becomes commerce, so it is
 * durable and safe to retry, never double-applied.
 *
 * Publishing never touches an earlier version. If anything about the
 * draft fails to compile, validate, or clear the publication authority
 * gate, the transaction rolls back and whatever was previously published
 * remains exactly as it was.
 */

import { publishMerchantLabDraft } from '../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireAdminAuthorization,
  requireIdempotencyKey,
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
    const operationKey = requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Request body must be an object');
    }
    const { draft_id: draftId, expected_revision: expectedRevision } = body;
    if (typeof draftId !== 'string' || draftId.length === 0) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'draft_id is required');
    }
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'expected_revision must be a positive integer');
    }
    const result = await publishMerchantLabDraft({ merchantId, draftId, expectedRevision, operationKey });
    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
