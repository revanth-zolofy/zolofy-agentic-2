/**
 * A merchant's presentation, for buyer surfaces that already hold
 * something merchant-scoped.
 *
 * PUBLIC AND UNAUTHENTICATED, because the surfaces that need it are: a
 * buyer opening /q/{sessionId} has an offer link, not an administrator
 * password, and the offer should still look like the business that made
 * it rather than a generic document.
 *
 * What it returns is presentation and nothing else -- name, location,
 * logo, cover, accent colour. No prices, no offerings, no policies, no
 * contract, and no `vibe_enabled`, so this can never become a way to read
 * what a merchant sells or whether their buyer surface is switched on.
 * See `readPublicMerchantBrand`.
 *
 * 404 for a merchant with nothing published, which is also, correctly, a
 * merchant who is not doing commerce in public.
 */

import { readPublicMerchantBrand } from '../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
} from '../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    const brand = await readPublicMerchantBrand(merchantId);
    if (brand === null) {
      throw new CoreHttpError(404, 'MERCHANT_BRAND_NOT_AVAILABLE', 'No published merchant here.');
    }
    return Response.json(brand);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
