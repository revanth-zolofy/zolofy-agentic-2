import { reconcileCoreExecution } from '../../../../../../../../../../../../opencommerce/_server/application';
import {
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
  requireAdminAuthorization,
  requireIdempotencyKey,
} from '../../../../../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: {
    params: Promise<{
      merchantId: string;
      sessionId: string;
      mandateId: string;
      executionAttemptId: string;
    }>;
  },
): Promise<Response> {
  try {
    const { merchantId, sessionId, mandateId, executionAttemptId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(sessionId, 'sessionId');
    assertResourceId(mandateId, 'mandateId');
    assertResourceId(executionAttemptId, 'executionAttemptId');
    requireAdminAuthorization(request);
    const operationKey = requireIdempotencyKey(request);
    return Response.json(await reconcileCoreExecution({
      merchantId,
      sessionId,
      mandateId,
      executionAttemptId,
      operationKey,
    }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
