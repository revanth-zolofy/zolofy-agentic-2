import { revokeCoreMandate } from '../../../../../../../../../../opencommerce/_server/application';
import {
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
  requireAdminAuthorization,
  requireIdempotencyKey,
} from '../../../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string; sessionId: string; mandateId: string }> },
): Promise<Response> {
  try {
    const { merchantId, sessionId, mandateId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(sessionId, 'sessionId');
    assertResourceId(mandateId, 'mandateId');
    requireAdminAuthorization(request);
    const operationKey = requireIdempotencyKey(request);
    return Response.json(await revokeCoreMandate({ merchantId, sessionId, mandateId, operationKey }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
