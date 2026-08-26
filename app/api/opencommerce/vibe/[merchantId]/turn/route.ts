/**
 * One Vibe Shopping conversational turn.
 *
 * Public by design: this is a buyer-facing surface a merchant links to from
 * their own website, so there is no password. It is also deliberately
 * incapable of changing anything — it creates no Session, no Quote, no
 * Event and no row. It reads the published contract, interprets language,
 * validates the result against that contract, and runs the pure resolver.
 *
 * Because it calls a language model, the request is bounded (message length
 * and history depth) so a single caller cannot drive unbounded inference
 * cost. See "known limitations" — this is not a substitute for rate
 * limiting, which this preview does not have.
 */

import { readPublicVibeExperience } from '../../../../../opencommerce/_server/application';
import {
  MAX_HISTORY_TURNS,
  MAX_MESSAGE_CHARS,
  runVibeTurn,
  type VibeTurnMessage,
} from '../../../../../opencommerce/_server/vibe-conversation';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
} from '../../../../../opencommerce/_server/request-boundary';
import {
  VIBE_TURN_RULES,
  anonymousIdentity,
  checkRateLimit,
  rateLimitStore,
} from '../../../../../opencommerce/_server/rate-limit';

export const runtime = 'nodejs';

function readHistory(value: unknown): readonly VibeTurnMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.role === 'buyer' || entry.role === 'agent')
    .filter((entry) => typeof entry.content === 'string')
    .slice(-MAX_HISTORY_TURNS)
    .map((entry) => ({
      role: entry.role as 'buyer' | 'agent',
      content: (entry.content as string).slice(0, MAX_MESSAGE_CHARS),
    }));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);

    /* Before any model call, and before reading a body of any size. */
    const decision = await checkRateLimit(
      rateLimitStore(), 'vibe:turn', anonymousIdentity(request), VIBE_TURN_RULES,
    );
    if (!decision.allowed) {
      return Response.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'You are sending messages faster than this preview allows. '
              + 'Wait a moment and try again — your conversation is not lost.',
          },
        },
        {
          status: 429,
          headers: {
            'retry-after': String(decision.retryAfterSeconds ?? 60),
            'cache-control': 'no-store',
          },
        },
      );
    }

    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Request body must be an object');
    }
    const message = body.message;
    if (typeof message !== 'string' || message.trim() === '') {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'message is required');
    }
    if (message.length > MAX_MESSAGE_CHARS) {
      throw new CoreHttpError(400, 'MESSAGE_TOO_LONG',
        `A message may be at most ${MAX_MESSAGE_CHARS} characters.`);
    }

    const experience = await readPublicVibeExperience(merchantId);
    if (experience === null) {
      throw new CoreHttpError(404, 'VIBE_NOT_AVAILABLE',
        'This merchant does not have a Vibe Shopping experience available.');
    }

    const result = await runVibeTurn({
      contract: experience.contract,
      profile: experience.profile,
      message: message.trim(),
      history: readHistory(body.history),
      requirements: isRecord(body.requirements) ? body.requirements : {},
    });

    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
