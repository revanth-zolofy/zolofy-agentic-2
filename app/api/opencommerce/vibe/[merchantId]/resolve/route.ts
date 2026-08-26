/**
 * Re-resolve requirements without a conversational turn.
 *
 * This exists for one reason: when a buyer refreshes mid-conversation, the
 * recovered requirements must be re-validated against the CURRENT published
 * contract and re-priced by the deterministic resolver before anything is
 * shown. Recovered browser state is treated exactly like a model proposal —
 * untrusted input that has to earn its way back into commercial state.
 *
 * That also means a merchant who republished while the buyer was away gets
 * the correct outcome: values that are no longer legal are dropped and
 * reported, and the price is whatever the new contract says.
 *
 * No model call, so this is cheap. It still creates nothing.
 */

import { readPublicVibeExperience } from '../../../../../opencommerce/_server/application';
import { resolve } from '../../../../../../packages/opencommerce-core/src/index';
import {
  validateCandidates,
  vibeContractView,
} from '../../../../../opencommerce/_lib/vibe-contract-view';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
} from '../../../../../opencommerce/_server/request-boundary';
import {
  VIBE_RESOLVE_RULES,
  anonymousIdentity,
  checkRateLimit,
  rateLimitStore,
} from '../../../../../opencommerce/_server/rate-limit';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);

    const decision = await checkRateLimit(
      rateLimitStore(), 'vibe:resolve', anonymousIdentity(request), VIBE_RESOLVE_RULES,
    );
    if (!decision.allowed) {
      return Response.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again shortly.' } },
        { status: 429, headers: { 'retry-after': String(decision.retryAfterSeconds ?? 60) } },
      );
    }

    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Request body must be an object');
    }

    const experience = await readPublicVibeExperience(merchantId);
    if (experience === null) {
      throw new CoreHttpError(404, 'VIBE_NOT_AVAILABLE',
        'This merchant does not have a Vibe Shopping experience available.');
    }
    const { contract, profile } = experience;

    const outcome = validateCandidates(
      contract,
      isRecord(body.requirements) ? body.requirements : {},
    );

    return Response.json({
      requirements: outcome.accepted,
      /* Anything the recovered state contained that the contract no longer
       * accepts — surfaced, never silently discarded. */
      rejected: outcome.rejected,
      resolution: resolve(contract, outcome.accepted),
      view: vibeContractView(contract, profile),
    });
  } catch (error) {
    return coreErrorResponse(error);
  }
}
