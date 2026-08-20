import { readCoreExecution } from '../../../../../../../../../../../opencommerce/_server/application';
import {
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
} from '../../../../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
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
    return Response.json(await readCoreExecution(merchantId, sessionId, mandateId, executionAttemptId));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
