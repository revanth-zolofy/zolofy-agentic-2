import { readCoreQuoteEvents } from '../../../../../../../../opencommerce/_server/application';
import {
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
} from '../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  context: { params: Promise<{ merchantId: string; quoteId: string }> },
): Promise<Response> {
  try {
    const { merchantId, quoteId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(quoteId, 'quoteId');
    return Response.json(await readCoreQuoteEvents(merchantId, quoteId));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
