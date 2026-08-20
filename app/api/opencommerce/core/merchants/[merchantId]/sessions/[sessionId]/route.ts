import { readCoreSession } from '../../../../../../../opencommerce/_server/application';
import {
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
} from '../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  context: { params: Promise<{ merchantId: string; sessionId: string }> },
): Promise<Response> {
  try {
    const { merchantId, sessionId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(sessionId, 'sessionId');
    return Response.json(await readCoreSession(merchantId, sessionId));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
