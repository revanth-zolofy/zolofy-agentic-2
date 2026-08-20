/**
 * The merchant's current published Commerce Contract.
 *
 * Public by design: a published contract is the merchant's declared commercial
 * definition, and is the same content buyers and agents already price against
 * through the Quote and Session routes. Drafts are never served here — only a
 * contract the merchant has actually published.
 *
 * This is what makes Core authoritative for published merchant identity: a
 * control surface with no local state can still discover who the merchant is
 * and what they currently stand behind.
 */

import { readPublishedCoreContract } from '../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
} from '../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    const contract = await readPublishedCoreContract(merchantId);
    if (contract === null) {
      throw new CoreHttpError(
        404,
        'PUBLISHED_CONTRACT_NOT_FOUND',
        'No authoritative published Core Contract exists for this merchant',
      );
    }
    return Response.json(contract);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
