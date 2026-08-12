import { publishLegacyContract } from '../../../../../../../opencommerce/_server/application';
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
    if (!isRecord(body)) throw new CoreHttpError(400, 'INVALID_REQUEST', 'Publication request must be an object');
    const contract = await publishLegacyContract({
      merchantId,
      operationKey,
      legacyContract: body.legacyContract,
      flowKey: body.flowKey,
      review: body.review,
    });
    return Response.json({ contract });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
