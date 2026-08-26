import { createHash } from 'node:crypto';

import { OpenCommerceService } from '../../../packages/opencommerce-core/src/index';
import { coreMandateJwtAuthority } from '../../api/mandate/merchantSigning';
import type { OpenCommerceSql, OpenCommerceTransactionSql } from './database';
import {
  PostgresContractRepository,
  PostgresEventRepository,
  PostgresExecutionRepository,
  PostgresMandateRepository,
  PostgresMerchantLabDraftRepository,
  PostgresQuoteRepository,
  PostgresSessionRepository,
  type PostgresEventRepositoryOptions,
} from './postgres-repositories';

export const OPERATION_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function assertOperationKey(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !OPERATION_KEY_PATTERN.test(value)) {
    throw new Error('Idempotency-Key must be 1-128 characters using letters, digits, dot, underscore, colon, or hyphen');
  }
}

function eventId(operationKey: string, ordinal: number, type: string): string {
  const digest = createHash('sha256')
    .update(operationKey)
    .update('\0')
    .update(String(ordinal))
    .update('\0')
    .update(type)
    .digest('hex');
  return `event:${digest}`;
}

export type CoreTransactionContext = {
  readonly sql: OpenCommerceTransactionSql;
  readonly contracts: PostgresContractRepository;
  readonly quotes: PostgresQuoteRepository;
  readonly sessions: PostgresSessionRepository;
  readonly mandates: PostgresMandateRepository;
  readonly executions: PostgresExecutionRepository;
  readonly events: PostgresEventRepository;
  /** Merchant Lab authoring drafts. Not a Core domain repository — carries
   *  no runtime authority and is untouched by OpenCommerceService. */
  readonly drafts: PostgresMerchantLabDraftRepository;
  readonly service: OpenCommerceService;
};

export type CoreTransactionOptions = {
  readonly events?: PostgresEventRepositoryOptions;
};

export class OperationReceiptError extends Error {
  readonly code = 'IDEMPOTENCY_CONFLICT';

  constructor(message = 'Idempotency-Key is already bound to a different logical request') {
    super(message);
    this.name = 'OperationReceiptError';
  }
}

function canonicalOperationValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalOperationValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, item]) => [key, canonicalOperationValue(item)]),
    );
  }
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) return value;
  throw new Error('Operation fingerprint input must be JSON-compatible');
}

export function operationFingerprint(value: unknown): string {
  const encoded = JSON.stringify(canonicalOperationValue(value));
  return `sha256:${createHash('sha256').update(encoded).digest('hex')}`;
}

const nodeHasher = {
  async sha256Hex(bytes: Uint8Array): Promise<string> {
    return createHash('sha256').update(bytes).digest('hex');
  },
};

export type DurableOperationOptions<T> = {
  readonly operationType: string;
  readonly requestFingerprint: string | ((context: CoreTransactionContext) => Promise<string>);
  readonly resultType: string;
  readonly resultReference: (result: T) => string | null;
};

export async function runDurableCoreTransaction<T>(
  sql: OpenCommerceSql,
  merchantId: string,
  operationKey: string,
  operation: DurableOperationOptions<T>,
  callback: (context: CoreTransactionContext) => Promise<T>,
  options: CoreTransactionOptions = {},
): Promise<T> {
  return runCoreTransaction(sql, merchantId, operationKey, async (context) => {
    const requestFingerprint = typeof operation.requestFingerprint === 'function'
      ? await operation.requestFingerprint(context)
      : operation.requestFingerprint;
    if (!/^sha256:[0-9a-f]{64}$/.test(requestFingerprint)) {
      throw new Error('requestFingerprint must be a sha256 digest');
    }
    const receipts = await context.sql<{
      readonly operation_type: string;
      readonly request_fingerprint: string;
      readonly result_type: string;
      readonly result_document: unknown;
    }[]>`
      SELECT operation_type, request_fingerprint, result_type, result_document
      FROM opencommerce_operations
      WHERE merchant_id = ${merchantId} AND operation_key = ${operationKey}
    `;
    const receipt = receipts[0];
    if (receipt !== undefined) {
      if (
        receipt.operation_type !== operation.operationType ||
        receipt.request_fingerprint !== requestFingerprint ||
        receipt.result_type !== operation.resultType
      ) {
        throw new OperationReceiptError();
      }
      return receipt.result_document as T;
    }
    const result = await callback(context);
    await context.sql`
      INSERT INTO opencommerce_operations (
        merchant_id, operation_key, operation_type, request_fingerprint,
        status, result_type, result_reference, result_document, completed_at
      ) VALUES (
        ${merchantId}, ${operationKey}, ${operation.operationType}, ${requestFingerprint},
        'completed', ${operation.resultType}, ${operation.resultReference(result)},
        ${context.sql.json(result as never)}, now()
      )
    `;
    return result;
  }, options);
}

export async function runCoreTransaction<T>(
  sql: OpenCommerceSql,
  merchantId: string,
  operationKey: string,
  callback: (context: CoreTransactionContext) => Promise<T>,
  options: CoreTransactionOptions = {},
): Promise<T> {
  if (merchantId.length === 0 || merchantId.length > 128) {
    throw new Error('merchantId must be 1-128 characters');
  }
  assertOperationKey(operationKey);
  const result = await sql.begin('isolation level read committed', async (transaction) => {
    await transaction`
      SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([merchantId, operationKey])}, 0))
    `;
    const contracts = new PostgresContractRepository(transaction, true);
    const quotes = new PostgresQuoteRepository(transaction, contracts, true);
    const sessions = new PostgresSessionRepository(transaction, contracts, quotes, true);
    const mandates = new PostgresMandateRepository(transaction, true);
    const executions = new PostgresExecutionRepository(transaction, true);
    const events = new PostgresEventRepository(transaction, options.events);
    const drafts = new PostgresMerchantLabDraftRepository(transaction);
    const service = new OpenCommerceService({
      contracts,
      quotes,
      sessions,
      mandates,
      executions,
      events,
      eventId,
      hasher: nodeHasher,
      mandateAuthorization: coreMandateJwtAuthority,
    });
    return callback({
      sql: transaction,
      contracts,
      quotes,
      sessions,
      mandates,
      executions,
      events,
      drafts,
      service,
    });
  });
  // Postgres.js unwraps callback arrays at the type level even when the callback
  // returns an application object. Runtime preserves the callback result.
  return result as unknown as T;
}
