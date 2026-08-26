/**
 * Merchant Lab's persisted authoring draft.
 *
 * Draft reads and writes are merchant-control operations, not buyer- or
 * agent-facing ones, so both methods here require the same server
 * administrator authorization every other merchant-control mutation in
 * this repo already requires. There is no per-merchant credential in this
 * codebase yet — tenancy is enforced by scoping every query to the
 * `merchantId` route parameter, exactly like every other admin-gated route.
 */

import {
  getOrCreateMerchantLabWorkspace,
  saveMerchantLabDraft,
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
    const workspace = await getOrCreateMerchantLabWorkspace(merchantId);
    return Response.json(workspace);
  } catch (error) {
    return coreErrorResponse(error);
  }
}

function assertDraftDocumentShape(value: unknown): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw new CoreHttpError(400, 'INVALID_DOCUMENT', 'document must be an object');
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
    const { draft_id: draftId, expected_revision: expectedRevision, document } = body;
    if (typeof draftId !== 'string' || draftId.length === 0) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'draft_id is required');
    }
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'expected_revision must be a positive integer');
    }
    assertDraftDocumentShape(document);

    const saved = await saveMerchantLabDraft({
      merchantId,
      draftId,
      expectedRevision,
      // The draft store trusts nothing about document SHAPE beyond "is an
      // object": every field is re-validated for real when the draft is
      // compiled, both by Test Resolution and by publish. Saving a
      // structurally odd draft is safe — it simply will not compile yet.
      document: document as never,
    });
    return Response.json(saved);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
