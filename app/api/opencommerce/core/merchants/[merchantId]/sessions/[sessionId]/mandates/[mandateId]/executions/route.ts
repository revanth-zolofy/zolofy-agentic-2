import { executeCoreMandate } from '../../../../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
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
    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Execution request must be an object');
    }
    // Amount, currency, adapter and outcome all derive from the persisted
    // Mandate. A caller may not supply any of them.
    if (Object.keys(body).length > 0) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Execution requests accept no fields');
    }
    return Response.json(await executeCoreMandate({ merchantId, sessionId, mandateId, operationKey }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
