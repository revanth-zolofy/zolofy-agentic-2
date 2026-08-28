import {
  canonicalize,
  createEvent,
  createQuote,
  assertValidSession,
  assertValidMandateRecord,
  assertValidExecutionAttempt,
  assertValidExternalAssertion,
  isEventType,
  isMoney,
  isSupportedCurrency,
  structuralScan,
  type CommerceEvent,
  type CurrencyCode,
  type EventPayload,
  type Quote,
  type QuoteStatus,
  type CommerceSession,
  type MandateRecord,
  type ExecutionAttempt,
  type ExternalAssertion,
} from '../../../packages/opencommerce-core/src/index';

export class StoredDomainError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'StoredDomainError';
  }
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new StoredDomainError('MALFORMED_STORED_DATA', `${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new StoredDomainError('MALFORMED_STORED_DATA', `${field} must be a non-empty string`);
  }
  return value;
}

function canonical(value: unknown): string {
  try {
    return canonicalize(value);
  } catch (error) {
    throw new StoredDomainError(
      'MALFORMED_STORED_DATA',
      `Stored domain JSON is not canonicalizable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const QUOTE_STATUSES: readonly QuoteStatus[] = [
  'draft',
  'needs_merchant_review',
  'issued',
  'accepted',
  'rejected',
];

function normalizedInputs(value: unknown): Readonly<Record<string, string | number | boolean>> {
  const input = record(value, 'Quote inputs');
  for (const [key, item] of Object.entries(input)) {
    if (key.length === 0) throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Quote input key is empty');
    if (
      typeof item !== 'string' &&
      typeof item !== 'boolean' &&
      !(typeof item === 'number' && Number.isSafeInteger(item) && !Object.is(item, -0))
    ) {
      throw new StoredDomainError('MALFORMED_STORED_QUOTE', `Quote input "${key}" is invalid`);
    }
  }
  return input as Readonly<Record<string, string | number | boolean>>;
}

function stringArray(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', `${field} must be a string array`);
  }
  return value;
}

function strictMoney(value: unknown, field: string, currency?: CurrencyCode): { readonly currency: CurrencyCode; readonly amount_minor: number } {
  const money = record(value, field);
  const keys = Object.keys(money);
  if (keys.length !== 2 || !keys.includes('currency') || !keys.includes('amount_minor')) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', `${field} has unknown or missing fields`);
  }
  if (!isMoney(money) || (currency !== undefined && money.currency !== currency)) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', `${field} is invalid money`);
  }
  return { currency: money.currency, amount_minor: money.amount_minor };
}

function lineItems(value: unknown, currency: CurrencyCode): Quote['line_items'] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Quote requires at least one line item');
  }
  const ids = new Set<string>();
  return value.map((raw, index) => {
    const line = record(raw, `Quote line ${index}`);
    const amount = strictMoney(line.amount, `Quote line ${index} amount`, currency);
    const expectedKeys = new Set([
      'line_id',
      'pricing_rule_id',
      'offering_id',
      'offering_type',
      'name',
      'amount',
      'applied_rules',
      'quantity_inputs',
      ...(line.unit_note === undefined ? [] : ['unit_note']),
    ]);
    if (Object.keys(line).some((key) => !expectedKeys.has(key))) {
      throw new StoredDomainError('MALFORMED_STORED_QUOTE', `Quote line ${index} has unknown fields`);
    }
    const lineId = nonEmptyString(line.line_id, `line_items/${index}/line_id`);
    if (ids.has(lineId)) {
      throw new StoredDomainError('MALFORMED_STORED_QUOTE', `Quote line id "${lineId}" is duplicated`);
    }
    ids.add(lineId);
    return {
      line_id: lineId,
      pricing_rule_id: nonEmptyString(line.pricing_rule_id, `line_items/${index}/pricing_rule_id`),
      offering_id: nonEmptyString(line.offering_id, `line_items/${index}/offering_id`),
      offering_type: nonEmptyString(line.offering_type, `line_items/${index}/offering_type`),
      name: nonEmptyString(line.name, `line_items/${index}/name`),
      amount,
      applied_rules: stringArray(line.applied_rules, `line_items/${index}/applied_rules`),
      quantity_inputs: stringArray(line.quantity_inputs, `line_items/${index}/quantity_inputs`),
      ...(line.unit_note === undefined
        ? {}
        : { unit_note: nonEmptyString(line.unit_note, `line_items/${index}/unit_note`) }),
    };
  });
}

export function loadStoredQuote(candidate: unknown, merchantId: string): Quote {
  const structural = structuralScan(candidate);
  if (structural.length > 0) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Stored Quote failed hostile-shape validation');
  }
  const quote = record(candidate, 'Quote');
  if (quote.merchant_id !== merchantId) {
    throw new StoredDomainError('MERCHANT_SCOPE_MISMATCH', 'Stored Quote crossed merchant scope');
  }
  const status = quote.status;
  if (typeof status !== 'string' || !QUOTE_STATUSES.includes(status as QuoteStatus)) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Stored Quote status is invalid');
  }
  const currency = quote.currency;
  if (!isSupportedCurrency(currency)) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Stored Quote currency is unsupported');
  }
  const total = strictMoney(quote.total, 'Quote total', currency);
  const createdAt = Date.parse(nonEmptyString(quote.created_at, 'created_at'));
  const expiresAt = Date.parse(nonEmptyString(quote.expires_at, 'expires_at'));
  const ttlMilliseconds = expiresAt - createdAt;
  if (
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(expiresAt) ||
    ttlMilliseconds <= 0 ||
    ttlMilliseconds % 1_000 !== 0
  ) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Stored Quote timestamps are invalid');
  }
  const contractVersion = quote.contract_version;
  if (!Number.isSafeInteger(contractVersion) || Number(contractVersion) < 1) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Stored Quote contract version is invalid');
  }
  const rebuilt = createQuote(
    {
      merchant_id: merchantId,
      contract_id: nonEmptyString(quote.contract_id, 'contract_id'),
      contract_version: Number(contractVersion),
      contract_hash: nonEmptyString(quote.contract_hash, 'contract_hash'),
      inputs: normalizedInputs(quote.inputs),
      line_items: lineItems(quote.line_items, currency),
      total,
      currency,
      ttl_seconds: ttlMilliseconds / 1_000,
    },
    {
      quoteId: nonEmptyString(quote.quote_id, 'quote_id'),
      now: createdAt,
      status: status as QuoteStatus,
    },
  );
  if (canonical(rebuilt) !== canonical(candidate)) {
    throw new StoredDomainError('MALFORMED_STORED_QUOTE', 'Stored Quote differs from its validated reconstruction');
  }
  return rebuilt;
}

export function loadStoredEvent(candidate: unknown, merchantId: string): CommerceEvent {
  const event = record(candidate, 'Event');
  if (event.merchant_id !== merchantId) {
    throw new StoredDomainError('MERCHANT_SCOPE_MISMATCH', 'Stored Event crossed merchant scope');
  }
  if (!isEventType(event.type)) {
    throw new StoredDomainError('MALFORMED_STORED_EVENT', 'Stored Event type is invalid');
  }
  const occurredAt = Date.parse(nonEmptyString(event.occurred_at, 'occurred_at'));
  if (!Number.isSafeInteger(occurredAt)) {
    throw new StoredDomainError('MALFORMED_STORED_EVENT', 'Stored Event timestamp is invalid');
  }
  const payload = record(event.payload, 'Event payload') as EventPayload;
  const rebuilt = createEvent({
    eventId: nonEmptyString(event.event_id, 'event_id'),
    merchantId,
    ...(event.session_id === undefined
      ? {}
      : { sessionId: nonEmptyString(event.session_id, 'session_id') }),
    ...(event.quote_id === undefined
      ? {}
      : { quoteId: nonEmptyString(event.quote_id, 'quote_id') }),
    ...(event.mandate_id === undefined
      ? {}
      : { mandateId: nonEmptyString(event.mandate_id, 'mandate_id') }),
    type: event.type,
    payload,
    now: occurredAt,
    idempotencyKey: nonEmptyString(event.idempotency_key, 'idempotency_key'),
  });
  if (canonical(rebuilt) !== canonical(candidate)) {
    throw new StoredDomainError('MALFORMED_STORED_EVENT', 'Stored Event differs from its validated reconstruction');
  }
  return rebuilt;
}

export function loadStoredSession(candidate: unknown, merchantId: string): CommerceSession {
  const session = assertValidSession(candidate);
  if (session.merchant_id !== merchantId) {
    throw new StoredDomainError('MERCHANT_SCOPE_MISMATCH', 'Stored Session crossed merchant scope');
  }
  if (canonical(session) !== canonical(candidate)) {
    throw new StoredDomainError('MALFORMED_STORED_SESSION', 'Stored Session differs from its validated reconstruction');
  }
  return session;
}

export function loadStoredMandate(candidate: unknown, merchantId: string): MandateRecord {
  const mandate = assertValidMandateRecord(candidate);
  if (mandate.body.merchant_id !== merchantId) {
    throw new StoredDomainError('MERCHANT_SCOPE_MISMATCH', 'Stored Mandate crossed merchant scope');
  }
  if (canonical(mandate) !== canonical(candidate)) {
    throw new StoredDomainError('MALFORMED_STORED_MANDATE', 'Stored Mandate differs from its validated reconstruction');
  }
  return mandate;
}

export function loadStoredExecution(candidate: unknown, merchantId: string): ExecutionAttempt {
  const execution = assertValidExecutionAttempt(candidate);
  if (execution.merchant_id !== merchantId) {
    throw new StoredDomainError('MERCHANT_SCOPE_MISMATCH', 'Stored ExecutionAttempt crossed merchant scope');
  }
  if (canonical(execution) !== canonical(candidate)) {
    throw new StoredDomainError(
      'MALFORMED_STORED_EXECUTION',
      'Stored ExecutionAttempt differs from its validated reconstruction',
    );
  }
  return execution;
}

export function loadStoredExternalAssertion(
  candidate: unknown,
  merchantId: string,
): ExternalAssertion {
  const assertion = assertValidExternalAssertion(candidate);
  if (assertion.merchant_id !== merchantId) {
    throw new StoredDomainError('MERCHANT_SCOPE_MISMATCH', 'Stored ExternalAssertion crossed merchant scope');
  }
  if (canonical(assertion) !== canonical(candidate)) {
    throw new StoredDomainError(
      'MALFORMED_STORED_EXTERNAL_ASSERTION',
      'Stored ExternalAssertion differs from its validated reconstruction',
    );
  }
  return assertion;
}

export function quoteWithoutStatus(quote: Quote): string {
  const { status: _status, ...content } = quote;
  return canonical(content);
}
