/**
 * The merchant's buyer-facing vocabulary, for the Vibe Shopping shell.
 *
 * Public, read-only, and price-free: this is the same projection the
 * conversation model is limited to, so the opening screen can name the
 * merchant and show what can be configured without ever implying a price
 * before deterministic resolution has produced one.
 */

import { readPublicVibeExperience } from '../../../../opencommerce/_server/application';
import { vibeContractView } from '../../../../opencommerce/_lib/vibe-contract-view';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
} from '../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    const experience = await readPublicVibeExperience(merchantId);
    if (experience === null) {
      throw new CoreHttpError(404, 'VIBE_NOT_AVAILABLE',
        'This merchant does not have a Vibe Shopping experience available.');
    }
    return Response.json({
      view: vibeContractView(experience.contract, experience.profile),
      contract_version: experience.contract.version,
      contract_hash: experience.contract.contract_hash,
    });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
