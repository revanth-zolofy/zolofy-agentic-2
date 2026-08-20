/**
 * Buyer authorization of a Commerce Session.
 *
 * Public on purpose: the buyer is not an administrator. What gates this route
 * is the single-use grant in the Authorization header, not an operator
 * password — which is exactly why the legacy administrator mandate route is
 * left untouched alongside it.
 *
 * The grant is read from a header rather than the body or the query string so
 * it never lands in a URL, a log line, or a referrer.
 */

import { authorizeCoreSession } from '../../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireIdempotencyKey,
  requireSessionAuthorizationGrant,
} from '../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

const DEFAULT_TTL_SECONDS = 900;
const MAX_TTL_SECONDS = 900;

function ttlSeconds(body: Record<string, unknown>): number {
  if (body.ttl_seconds === undefined) return DEFAULT_TTL_SECONDS;
  if (
    typeof body.ttl_seconds !== 'number' ||
    !Number.isSafeInteger(body.ttl_seconds) ||
    body.ttl_seconds < 1 ||
    body.ttl_seconds > MAX_TTL_SECONDS
  ) {
    throw new CoreHttpError(400, 'INVALID_TTL', 'ttl_seconds must be an integer from 1 to 900');
  }
  return body.ttl_seconds;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string; sessionId: string }> },
): Promise<Response> {
  try {
    const { merchantId, sessionId } = await context.params;
    assertMerchantId(merchantId);
    assertResourceId(sessionId, 'sessionId');
    const grant = requireSessionAuthorizationGrant(request);
    const operationKey = requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Authorization request must be an object');
    }
    if (Object.keys(body).some((key) => key !== 'quote_id' && key !== 'ttl_seconds')) {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'Authorization accepts only quote_id and ttl_seconds');
    }
    // The Quote is named explicitly. Authorizing "whatever the Session happens
    // to hold right now" would let a replaced Quote inherit a buyer's consent.
    if (typeof body.quote_id !== 'string') {
      throw new CoreHttpError(400, 'INVALID_REQUEST', 'quote_id is required');
    }
    assertResourceId(body.quote_id, 'quote_id');

    return Response.json(await authorizeCoreSession({
      merchantId,
      sessionId,
      quoteId: body.quote_id,
      grant,
      operationKey,
      ttlSeconds: ttlSeconds(body),
    }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
