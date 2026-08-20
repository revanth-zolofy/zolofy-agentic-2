import { issueCoreMandate } from '../../../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  assertResourceId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireAdminAuthorization,
  requireIdempotencyKey,
} from '../../../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

const DEFAULT_TTL_SECONDS = 900;
const MAX_TTL_SECONDS = 900;

function ttlSeconds(body: Record<string, unknown>): number {
  const keys = Object.keys(body);
  if (keys.some((key) => key !== 'ttl_seconds')) {
    throw new CoreHttpError(400, 'INVALID_REQUEST', 'Mandate issuance accepts only ttl_seconds');
  }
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
    requireAdminAuthorization(request);
    const operationKey = requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) throw new CoreHttpError(400, 'INVALID_REQUEST', 'Mandate request must be an object');
    return Response.json(await issueCoreMandate({
      merchantId,
      sessionId,
      operationKey,
      ttlSeconds: ttlSeconds(body),
    }));
  } catch (error) {
    return coreErrorResponse(error);
  }
}
