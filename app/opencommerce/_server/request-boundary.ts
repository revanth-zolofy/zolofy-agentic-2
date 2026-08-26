import { timingSafeEqual } from 'node:crypto';

import { ContractValidationError } from '../../../packages/opencommerce-core/src/index';
import { requiredServerEnvironment } from './database';
import { isAuthorizationGrant } from './session-authorization';
import { assertOperationKey } from './unit-of-work';

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_BODY_BYTES = 256 * 1024;

export class CoreHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'CoreHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function assertMerchantId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw new CoreHttpError(400, 'INVALID_MERCHANT_ID', 'merchantId is invalid');
  }
}

export function assertResourceId(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw new CoreHttpError(400, 'INVALID_RESOURCE_ID', `${label} is invalid`);
  }
}

export function requireIdempotencyKey(request: Request): string {
  const value = request.headers.get('idempotency-key');
  try {
    assertOperationKey(value);
  } catch {
    throw new CoreHttpError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key is required and must use 1-128 safe characters');
  }
  return value;
}

export function requireAdminAuthorization(request: Request): void {
  const expected = requiredServerEnvironment('OC_CORE_ADMIN_PASSWORD');
  const authorization = request.headers.get('authorization');
  const supplied = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (
    expectedBuffer.length !== suppliedBuffer.length ||
    !timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    throw new CoreHttpError(401, 'ADMIN_AUTH_REQUIRED', 'Valid OpenCommerce administrator authorization is required');
  }
}

/**
 * Read the buyer's single-use authorization grant from the Authorization
 * header, as `Grant <secret>`.
 *
 * Format is validated here so a malformed value is refused at the boundary;
 * whether the secret is *correct* is decided later, against the stored digest,
 * in constant time.
 */
export function requireSessionAuthorizationGrant(request: Request): string {
  const authorization = request.headers.get('authorization');
  const supplied = authorization?.startsWith('Grant ') ? authorization.slice(6) : '';
  if (!isAuthorizationGrant(supplied)) {
    throw new CoreHttpError(
      401,
      'AUTHORIZATION_GRANT_REQUIRED',
      'A buyer authorization grant is required as "Authorization: Grant <grant>"',
    );
  }
  return supplied;
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const declaredBytes = Number(declared);
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0) {
      throw new CoreHttpError(400, 'INVALID_CONTENT_LENGTH', 'Content-Length must be a non-negative integer');
    }
    if (declaredBytes > MAX_BODY_BYTES) {
      void request.body?.cancel().catch(() => undefined);
      throw new CoreHttpError(413, 'REQUEST_TOO_LARGE', 'Request body exceeds the OpenCommerce limit');
    }
  }
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  if (reader !== undefined) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new CoreHttpError(413, 'REQUEST_TOO_LARGE', 'Request body exceeds the OpenCommerce limit');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    throw new CoreHttpError(400, 'INVALID_JSON', 'Request body must be valid UTF-8 JSON');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CoreHttpError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateRawInputs(value: unknown): Record<string, string | number | boolean | null> {
  if (!isRecord(value) || Object.keys(value).length > 64) {
    throw new CoreHttpError(400, 'INVALID_INPUTS', 'inputs must be an object containing at most 64 values');
  }
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, input] of Object.entries(value)) {
    if (!IDENTIFIER.test(key)) throw new CoreHttpError(400, 'INVALID_INPUTS', `Input key "${key}" is invalid`);
    if (
      input !== null &&
      typeof input !== 'string' &&
      typeof input !== 'number' &&
      typeof input !== 'boolean'
    ) {
      throw new CoreHttpError(400, 'INVALID_INPUTS', `Input "${key}" must be a scalar value`);
    }
    if (typeof input === 'string' && input.length > 2048) {
      throw new CoreHttpError(400, 'INVALID_INPUTS', `Input "${key}" exceeds the length limit`);
    }
    if (typeof input === 'number' && !Number.isSafeInteger(input)) {
      throw new CoreHttpError(400, 'INVALID_INPUTS', `Input "${key}" must be a safe integer`);
    }
    result[key] = input;
  }
  return result;
}

const EXPLICIT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  // Buyer-authorization outcomes, mapped explicitly so they never fall through
  // the pattern rules below to a misleading 500.
  AUTHORIZATION_GRANT_REQUIRED: 401,
  AUTHORIZATION_GRANT_INVALID: 401,
  AUTHORIZATION_GRANT_EXPIRED: 401,
  AUTHORIZATION_ALREADY_USED: 409,
  AUTHORIZATION_NOT_ARMED: 409,
  AUTHORIZATION_QUOTE_MISMATCH: 409,
  SESSION_AUTHORIZATION_INVALID: 409,
  QUOTE_EXPIRED: 409,
  QUOTE_NOT_AWAITING_REVIEW: 409,
  // Reachable for the first time through buyer authorization; without an
  // explicit mapping it would fall through to a misleading 500.
  CONTRACT_CHANGED: 409,
  MERCHANT_APPROVAL_REQUIRED: 409,
});

function statusForCode(code: string): number {
  const explicit = EXPLICIT_STATUS[code];
  if (explicit !== undefined) return explicit;
  if (/NOT_FOUND/.test(code)) return 404;
  if (
    code === 'MANDATE_NOT_ACTIVE' ||
    code === 'EXECUTION_NOT_PENDING' ||
    code === 'EXECUTION_NOT_IN_DOUBT'
  ) return 409;
  if (/AUTH|UNAUTHORIZED/.test(code)) return 401;
  if (/CONFLICT|IMMUTABLE|STALE/.test(code)) return 409;
  if (/PUBLICATION|AUTHORIZED|INVALID|MISMATCH|REQUIRED|UNRESOLVABLE/.test(code)) return 422;
  return 500;
}

export function coreErrorResponse(error: unknown): Response {
  if (error instanceof CoreHttpError) {
    return Response.json({ error: { code: error.code, message: error.message, details: error.details } }, { status: error.status });
  }

  /* A contract that does not validate is a CALLER-CORRECTABLE fault, not a
   * server fault.
   *
   * `ContractValidationError` is the one error class crossing this boundary
   * that carries its detail in `issues` and deliberately has no `code`
   * property -- Core's validation taxonomy is per-issue, not per-error. The
   * generic path below reads `error.code`, finds nothing, and therefore
   * reported every invalid draft as `OPENCOMMERCE_SERVER_ERROR` / 500
   * "OpenCommerce persistence operation failed closed". That message named
   * the wrong subsystem: persistence had already succeeded, and what failed
   * was compilation of the draft that was read back.
   *
   * This still fails closed -- the request is refused and nothing is
   * written, exactly as before. It only stops lying about why, and hands
   * back the issue list the merchant needs in order to fix their own
   * draft. */
  if (error instanceof ContractValidationError) {
    return Response.json(
      {
        error: {
          code: 'CONTRACT_INVALID',
          message: error.message,
          details: { issues: error.issues },
        },
      },
      { status: 422 },
    );
  }

  const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof candidate?.code === 'string' ? candidate.code : 'OPENCOMMERCE_SERVER_ERROR';
  const status = statusForCode(code);
  const message = status === 500
    ? 'OpenCommerce persistence operation failed closed'
    : typeof candidate?.message === 'string' ? candidate.message : 'OpenCommerce request failed';
  if (status === 500) console.error('OpenCommerce server error', error);
  return Response.json({ error: { code, message, ...(status === 500 ? {} : { details: candidate?.details }) } }, { status });
}
