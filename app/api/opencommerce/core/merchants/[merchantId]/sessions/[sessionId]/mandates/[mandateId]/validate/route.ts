import { validateCoreMandate } from '../../../../../../../../../../opencommerce/_server/application';
import {
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
} from '../../../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function POST(
  _request: Request,
  context: { params: Promise<{ merchantId: string; sessionId: string; mandateId: string }> },
): Promise<Response> {
  try {
    const { merchantId, sessionId, mandateId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(sessionId, 'sessionId');
    assertResourceId(mandateId, 'mandateId');
    return Response.json(await validateCoreMandate({ merchantId, sessionId, mandateId }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
