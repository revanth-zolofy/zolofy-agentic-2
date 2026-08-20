import { createPublicCommerceSession } from '../../../../../../opencommerce/_server/application';
import {
  CoreHttpError,
  assertMerchantId,
  coreErrorResponse,
  isRecord,
  readJsonBody,
  requireIdempotencyKey,
  validateRawInputs,
} from '../../../../../../opencommerce/_server/request-boundary';

export const runtime = 'nodejs';

const MAX_SESSION_INTENT_CHARS = 4096;

function validateIntent(value: unknown): string {
  if (typeof value !== 'string') {
    throw new CoreHttpError(400, 'INVALID_INTENT', 'intent must be a non-empty string');
  }
  if (value.trim().length === 0) {
    throw new CoreHttpError(400, 'INVALID_INTENT', 'intent must not be empty');
  }
  if (value.length > MAX_SESSION_INTENT_CHARS) {
    throw new CoreHttpError(400, 'INVALID_INTENT', 'intent exceeds the length limit');
  }
  return value;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string }> },
): Promise<Response> {
  try {
    const { merchantId } = await context.params;
    assertMerchantId(merchantId);
    const operationKey = requireIdempotencyKey(request);
    const body = await readJsonBody(request);
    if (!isRecord(body)) throw new CoreHttpError(400, 'INVALID_REQUEST', 'Session request must be an object');
    const result = await createPublicCommerceSession({
      merchantId,
      operationKey,
      intent: validateIntent(body.intent),
      inputs: validateRawInputs(body.inputs),
    });
    return Response.json(result);
  } catch (error) {
    return coreErrorResponse(error);
  }
}
