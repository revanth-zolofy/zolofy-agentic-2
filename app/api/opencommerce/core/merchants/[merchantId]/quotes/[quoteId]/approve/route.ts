/**
 * Merchant approval of a resolved Quote.
 *
 * Administrator-gated, because approval is the merchant's authority: it
 * declares that the merchant stands behind these exact commercial terms.
 *
 * It does not create transaction authority. A Mandate requires both halves —
 * merchant approval AND buyer authorization — and this route deliberately
 * performs only the first.
 */

import { approveCoreQuote } from '../../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireAdminAuthorization,
  requireIdempotencyKey,
} from '../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string; quoteId: string }> },
): Promise<Response> {
  try {
    const { merchantId, quoteId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(quoteId, 'quoteId');
    requireAdminAuthorization(request);
    const operationKey = requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body) || Object.keys(body).length > 0) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Quote approval accepts no request fields');
    }
    return Response.json(await approveCoreQuote({ merchantId, quoteId, operationKey }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
