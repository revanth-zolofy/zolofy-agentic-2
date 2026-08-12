import { createPublicDraftQuote } from '../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireIdempotencyKey,
  validateRawInputs,
} from '../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    const operationKey = requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) throw new CoreHttpError(400, 'INVALID_REQUEST', 'Quote request must be an object');
    const result = await createPublicDraftQuote({
      merchantId,
      operationKey,
      inputs: validateRawInputs(body.inputs),
    });
    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
