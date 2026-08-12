import {
  canTransition,
  canonicalize,
  evaluatePublication,
  isEditableStatus,
  loadContract,
  type AppendResult,
  type CommerceContractV0,
  type CommerceEvent,
  type ContractId,
  type ContractRepository,
  type ContractSummary,
  type EventRepository,
  type MerchantId,
  type Quote,
  type QuoteId,
  type QuoteRepository,
  type QuoteSummary,
} from '../../../packages/opencommerce-core/src/index';
import type { OpenCommerceQueryable } from './database';
import {
  loadStoredEvent,
  loadStoredQuote,
  quoteWithoutStatus,
} from './stored-domain-validation';

export type PostgresRepositoryErrorCode =
  | 'MERCHANT_SCOPE_MISMATCH'
  | 'CONTRACT_INVALID'
  | 'CONTRACT_NOT_FOUND'
  | 'CONTRACT_VERSION_CONFLICT'
  | 'PUBLICATION_BLOCKED'
  | 'QUOTE_INVALID'
  | 'QUOTE_NOT_FOUND'
  | 'QUOTE_IMMUTABLE'
  | 'QUOTE_TRANSITION_INVALID'
  | 'QUOTE_CONTRACT_MISMATCH'
  | 'EVENT_INVALID'
  | 'EVENT_ID_CONFLICT'
  | 'STORAGE_CORRUPT';

export class PostgresRepositoryError extends Error {
  constructor(
    readonly code: PostgresRepositoryErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'PostgresRepositoryError';
  }
}

type ContractRow = { readonly document: unknown };
type QuoteRow = { readonly document: unknown };
type EventRow = {
  readonly event_id: string;
  readonly merchant_id: string;
  readonly quote_id: string | null;
  readonly type: string;
  readonly payload: unknown;
  readonly occurred_at: Date | string;
  readonly idempotency_key: string;
};

function iso(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new PostgresRepositoryError('STORAGE_CORRUPT', 'Stored timestamp is invalid');
  }
  return parsed.toISOString();
}

function json(sql: OpenCommerceQueryable, value: unknown) {
  return sql.json(value as never);
}

function sameCanonical(left: unknown, right: unknown): boolean {
  return canonicalize(left) === canonicalize(right);
}

async function ensureMerchant(sql: OpenCommerceQueryable, merchantId: string): Promise<void> {
  await sql`
    INSERT INTO opencommerce_merchants (merchant_id)
    VALUES (${merchantId})
    ON CONFLICT (merchant_id) DO UPDATE SET updated_at = now()
  `;
}

async function verifiedContract(candidate: unknown, merchantId: string): Promise<CommerceContractV0> {
  const loaded = await loadContract(candidate);
  if (!loaded.ok) {
    throw new PostgresRepositoryError(
      'CONTRACT_INVALID',
      'Stored Contract failed Core validation or hash verification',
      { issues: loaded.issues },
    );
  }
  if (loaded.value.merchant_id !== merchantId) {
    throw new PostgresRepositoryError('MERCHANT_SCOPE_MISMATCH', 'Stored Contract crossed merchant scope');
  }
  return loaded.value;
}

function contractSummary(contract: CommerceContractV0): ContractSummary {
  return {
    contract_id: contract.contract_id,
    merchant_id: contract.merchant_id,
    version: contract.version,
    status: contract.status,
    contract_hash: contract.contract_hash,
    created_at: contract.created_at,
  };
}

export class PostgresContractRepository implements ContractRepository {
  constructor(
    private readonly sql: OpenCommerceQueryable,
    private readonly lockReads = false,
  ) {}

  async getContract(
    merchantId: MerchantId,
    contractId: ContractId,
  ): Promise<CommerceContractV0 | null> {
    const rows = this.lockReads
      ? await this.sql<ContractRow[]>`
          SELECT document
          FROM opencommerce_contracts
          WHERE merchant_id = ${merchantId} AND contract_id = ${contractId}
          ORDER BY version DESC
          LIMIT 1
          FOR UPDATE
        `
      : await this.sql<ContractRow[]>`
          SELECT document
          FROM opencommerce_contracts
          WHERE merchant_id = ${merchantId} AND contract_id = ${contractId}
          ORDER BY version DESC
          LIMIT 1
        `;
    return rows[0] === undefined ? null : verifiedContract(rows[0].document, merchantId);
  }

  async getExactContractVersion(
    merchantId: MerchantId,
    contractId: ContractId,
    version: number,
    contractHash: string,
  ): Promise<CommerceContractV0 | null> {
    const rows = this.lockReads
      ? await this.sql<ContractRow[]>`
          SELECT document
          FROM opencommerce_contracts
          WHERE merchant_id = ${merchantId}
            AND contract_id = ${contractId}
            AND version = ${version}
            AND contract_hash = ${contractHash}
          LIMIT 1
          FOR SHARE
        `
      : await this.sql<ContractRow[]>`
          SELECT document
          FROM opencommerce_contracts
          WHERE merchant_id = ${merchantId}
            AND contract_id = ${contractId}
            AND version = ${version}
            AND contract_hash = ${contractHash}
          LIMIT 1
        `;
    return rows[0] === undefined ? null : verifiedContract(rows[0].document, merchantId);
  }

  async listContracts(merchantId: MerchantId): Promise<readonly ContractSummary[]> {
    const rows = await this.sql<ContractRow[]>`
      SELECT document
      FROM opencommerce_contracts
      WHERE merchant_id = ${merchantId}
      ORDER BY contract_id, version DESC
    `;
    return Promise.all(rows.map(async (row) => contractSummary(await verifiedContract(row.document, merchantId))));
  }

  async getPublishedContract(merchantId: MerchantId): Promise<CommerceContractV0 | null> {
    const rows = this.lockReads
      ? await this.sql<ContractRow[]>`
          SELECT document
          FROM opencommerce_contracts
          WHERE merchant_id = ${merchantId} AND status = 'published'
          LIMIT 1
          FOR SHARE
        `
      : await this.sql<ContractRow[]>`
          SELECT document
          FROM opencommerce_contracts
          WHERE merchant_id = ${merchantId} AND status = 'published'
          LIMIT 1
        `;
    if (rows[0] === undefined) return null;
    const contract = await verifiedContract(rows[0].document, merchantId);
    if (contract.status !== 'published') {
      throw new PostgresRepositoryError('STORAGE_CORRUPT', 'Published Contract row contains another status');
    }
    return contract;
  }

  async putDraft(merchantId: MerchantId, contract: CommerceContractV0): Promise<void> {
    if (contract.merchant_id !== merchantId) {
      throw new PostgresRepositoryError('MERCHANT_SCOPE_MISMATCH', 'Cannot store another merchant’s Contract');
    }
    const draft = await verifiedContract(contract, merchantId);
    if (draft.status !== 'draft') {
      throw new PostgresRepositoryError('CONTRACT_INVALID', 'putDraft accepts only draft Contracts');
    }
    await ensureMerchant(this.sql, merchantId);
    const latest = await this.sql<ContractRow[]>`
      SELECT document
      FROM opencommerce_contracts
      WHERE merchant_id = ${merchantId} AND contract_id = ${draft.contract_id}
      ORDER BY version DESC
      LIMIT 1
      FOR UPDATE
    `;
    if (latest[0] !== undefined) {
      const previous = await verifiedContract(latest[0].document, merchantId);
      if (draft.version < previous.version) {
        throw new PostgresRepositoryError('CONTRACT_VERSION_CONFLICT', 'Contract version cannot regress');
      }
      if (draft.version === previous.version) {
        if (!sameCanonical(draft, previous)) {
          throw new PostgresRepositoryError(
            'CONTRACT_VERSION_CONFLICT',
            'A Contract version is immutable once stored',
          );
        }
        return;
      }
    }
    await this.sql`
      INSERT INTO opencommerce_contracts (
        merchant_id,
        contract_id,
        version,
        schema_version,
        status,
        contract_hash,
        document,
        created_at,
        updated_at
      ) VALUES (
        ${merchantId},
        ${draft.contract_id},
        ${draft.version},
        ${draft.schema_version},
        ${draft.status},
        ${draft.contract_hash},
        ${json(this.sql, draft)},
        ${draft.created_at},
        ${draft.updated_at ?? null}
      )
    `;
  }

  async publish(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0> {
    const rows = await this.sql<ContractRow[]>`
      SELECT document
      FROM opencommerce_contracts
      WHERE merchant_id = ${merchantId} AND contract_id = ${contractId}
      ORDER BY version DESC
      LIMIT 1
      FOR UPDATE
    `;
    if (rows[0] === undefined) {
      throw new PostgresRepositoryError('CONTRACT_NOT_FOUND', `Contract "${contractId}" was not found`);
    }
    const draft = await verifiedContract(rows[0].document, merchantId);
    if (draft.status === 'published') return draft;
    if (draft.status !== 'draft') {
      throw new PostgresRepositoryError('PUBLICATION_BLOCKED', 'Only a draft Contract can be published');
    }
    const authority = evaluatePublication(draft);
    if (!authority.publishable) {
      throw new PostgresRepositoryError(
        'PUBLICATION_BLOCKED',
        'Core publication authority gate blocked the Contract',
        { blockers: authority.blockers },
      );
    }
    const currentRows = await this.sql<{ readonly contract_id: string; readonly version: number }[]>`
      SELECT contract_id, version
      FROM opencommerce_contracts
      WHERE merchant_id = ${merchantId} AND status = 'published'
      FOR UPDATE
    `;
    for (const current of currentRows) {
      await this.sql`
        UPDATE opencommerce_contracts
        SET status = 'archived', document = jsonb_set(document, '{status}', '"archived"'::jsonb, false)
        WHERE merchant_id = ${merchantId}
          AND contract_id = ${current.contract_id}
          AND version = ${current.version}
          AND status = 'published'
      `;
    }
    const updated = await this.sql<ContractRow[]>`
      UPDATE opencommerce_contracts
      SET status = 'published', document = jsonb_set(document, '{status}', '"published"'::jsonb, false)
      WHERE merchant_id = ${merchantId}
        AND contract_id = ${contractId}
        AND version = ${draft.version}
        AND status = 'draft'
      RETURNING document
    `;
    if (updated[0] === undefined) {
      throw new PostgresRepositoryError('PUBLICATION_BLOCKED', 'Contract publication lost a concurrent update');
    }
    return verifiedContract(updated[0].document, merchantId);
  }
}

function sameIdentity(left: Quote, right: Quote): boolean {
  return (
    left.quote_id === right.quote_id &&
    left.merchant_id === right.merchant_id &&
    left.contract_id === right.contract_id &&
    left.contract_version === right.contract_version &&
    left.contract_hash === right.contract_hash &&
    left.currency === right.currency &&
    left.created_at === right.created_at &&
    left.expires_at === right.expires_at &&
    sameCanonical(left.inputs, right.inputs)
  );
}

function editableLineChangeAllowed(previous: Quote, candidate: Quote): boolean {
  const previousById = new Map(previous.line_items.map((line) => [line.line_id, line]));
  return candidate.line_items.every((line) => {
    const before = previousById.get(line.line_id);
    if (before === undefined) return false;
    const { amount: _beforeAmount, ...beforeShape } = before;
    const { amount: _afterAmount, ...afterShape } = line;
    return sameCanonical(beforeShape, afterShape);
  });
}

function quoteSummary(quote: Quote): QuoteSummary {
  return {
    quote_id: quote.quote_id,
    merchant_id: quote.merchant_id,
    contract_hash: quote.contract_hash,
    status: quote.status,
    created_at: quote.created_at,
    expires_at: quote.expires_at,
  };
}

export class PostgresQuoteRepository implements QuoteRepository {
  constructor(
    private readonly sql: OpenCommerceQueryable,
    private readonly contracts = new PostgresContractRepository(sql),
    private readonly lockReads = false,
  ) {}

  async getQuote(merchantId: MerchantId, quoteId: QuoteId): Promise<Quote | null> {
    const rows = this.lockReads
      ? await this.sql<QuoteRow[]>`
          SELECT document
          FROM opencommerce_quotes
          WHERE merchant_id = ${merchantId} AND quote_id = ${quoteId}
          LIMIT 1
          FOR UPDATE
        `
      : await this.sql<QuoteRow[]>`
          SELECT document
          FROM opencommerce_quotes
          WHERE merchant_id = ${merchantId} AND quote_id = ${quoteId}
          LIMIT 1
        `;
    return rows[0] === undefined ? null : loadStoredQuote(rows[0].document, merchantId);
  }

  async listQuotes(merchantId: MerchantId): Promise<readonly QuoteSummary[]> {
    const rows = await this.sql<QuoteRow[]>`
      SELECT document
      FROM opencommerce_quotes
      WHERE merchant_id = ${merchantId}
      ORDER BY created_at DESC, quote_id
    `;
    return rows.map((row) => quoteSummary(loadStoredQuote(row.document, merchantId)));
  }

  async putQuote(merchantId: MerchantId, quote: Quote): Promise<void> {
    const candidate = loadStoredQuote(quote, merchantId);
    const bound = await this.contracts.getExactContractVersion(
      merchantId,
      candidate.contract_id,
      candidate.contract_version,
      candidate.contract_hash,
    );
    if (bound === null) {
      throw new PostgresRepositoryError(
        'QUOTE_CONTRACT_MISMATCH',
        'Quote does not bind to an exact stored Contract version and hash',
      );
    }
    const rows = await this.sql<QuoteRow[]>`
      SELECT document
      FROM opencommerce_quotes
      WHERE merchant_id = ${merchantId} AND quote_id = ${candidate.quote_id}
      LIMIT 1
      FOR UPDATE
    `;
    if (rows[0] === undefined) {
      await this.sql`
        INSERT INTO opencommerce_quotes (
          merchant_id,
          quote_id,
          contract_id,
          contract_version,
          contract_hash,
          status,
          currency,
          total_amount_minor,
          document,
          created_at,
          expires_at
        ) VALUES (
          ${merchantId},
          ${candidate.quote_id},
          ${candidate.contract_id},
          ${candidate.contract_version},
          ${candidate.contract_hash},
          ${candidate.status},
          ${candidate.currency},
          ${candidate.total.amount_minor},
          ${json(this.sql, candidate)},
          ${candidate.created_at},
          ${candidate.expires_at}
        )
      `;
      return;
    }

    const previous = loadStoredQuote(rows[0].document, merchantId);
    if (!sameIdentity(previous, candidate)) {
      throw new PostgresRepositoryError('QUOTE_INVALID', 'Quote identity, inputs, and contract binding are immutable');
    }
    if (previous.status === 'accepted' || previous.status === 'rejected') {
      throw new PostgresRepositoryError('QUOTE_IMMUTABLE', `Quote is terminal in ${previous.status}`);
    }
    if (previous.status === 'issued') {
      if (
        !canTransition(previous.status, candidate.status) ||
        quoteWithoutStatus(previous) !== quoteWithoutStatus(candidate)
      ) {
        throw new PostgresRepositoryError(
          'QUOTE_IMMUTABLE',
          'Issued Quote commercial content is immutable and only accepted/rejected transitions are allowed',
        );
      }
    } else if (candidate.status !== previous.status) {
      if (
        !canTransition(previous.status, candidate.status) ||
        quoteWithoutStatus(previous) !== quoteWithoutStatus(candidate)
      ) {
        throw new PostgresRepositoryError(
          'QUOTE_TRANSITION_INVALID',
          `Quote transition ${previous.status} -> ${candidate.status} is invalid`,
        );
      }
    } else if (!isEditableStatus(previous.status) || !editableLineChangeAllowed(previous, candidate)) {
      throw new PostgresRepositoryError('QUOTE_IMMUTABLE', 'Quote change is not permitted by Core edit semantics');
    }

    await this.sql`
      UPDATE opencommerce_quotes
      SET status = ${candidate.status},
          total_amount_minor = ${candidate.total.amount_minor},
          document = ${json(this.sql, candidate)}
      WHERE merchant_id = ${merchantId} AND quote_id = ${candidate.quote_id}
    `;
  }
}

function eventFromRow(row: EventRow, merchantId: string): CommerceEvent {
  return loadStoredEvent({
    event_id: row.event_id,
    merchant_id: row.merchant_id,
    ...(row.quote_id === null ? {} : { quote_id: row.quote_id }),
    type: row.type,
    payload: row.payload,
    occurred_at: iso(row.occurred_at),
    idempotency_key: row.idempotency_key,
  }, merchantId);
}

export type PostgresEventRepositoryOptions = {
  readonly beforeAppend?: (event: CommerceEvent) => void | Promise<void>;
};

export class PostgresEventRepository implements EventRepository {
  constructor(
    private readonly sql: OpenCommerceQueryable,
    private readonly options: PostgresEventRepositoryOptions = {},
  ) {}

  async appendEvent(
    merchantId: MerchantId,
    event: CommerceEvent,
    idempotencyKey: string,
  ): Promise<AppendResult> {
    const candidate = loadStoredEvent(event, merchantId);
    if (candidate.idempotency_key !== idempotencyKey) {
      throw new PostgresRepositoryError('EVENT_INVALID', 'Event and append idempotency keys disagree');
    }
    await this.options.beforeAppend?.(candidate);
    await ensureMerchant(this.sql, merchantId);
    try {
      const inserted = await this.sql<EventRow[]>`
        INSERT INTO opencommerce_events (
          merchant_id,
          event_id,
          quote_id,
          type,
          payload,
          occurred_at,
          idempotency_key
        ) VALUES (
          ${merchantId},
          ${candidate.event_id},
          ${candidate.quote_id ?? null},
          ${candidate.type},
          ${json(this.sql, candidate.payload)},
          ${candidate.occurred_at},
          ${idempotencyKey}
        )
        ON CONFLICT (merchant_id, idempotency_key) DO NOTHING
        RETURNING event_id, merchant_id, quote_id, type, payload, occurred_at, idempotency_key
      `;
      if (inserted[0] !== undefined) {
        return { appended: true, event: eventFromRow(inserted[0], merchantId) };
      }
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505'
      ) {
        throw new PostgresRepositoryError('EVENT_ID_CONFLICT', 'Event id is already bound to another append');
      }
      throw error;
    }
    const replay = await this.sql<EventRow[]>`
      SELECT event_id, merchant_id, quote_id, type, payload, occurred_at, idempotency_key
      FROM opencommerce_events
      WHERE merchant_id = ${merchantId} AND idempotency_key = ${idempotencyKey}
      LIMIT 1
    `;
    if (replay[0] === undefined) {
      throw new PostgresRepositoryError('STORAGE_CORRUPT', 'Idempotent Event replay row disappeared');
    }
    return { appended: false, event: eventFromRow(replay[0], merchantId) };
  }

  async listEvents(merchantId: MerchantId, quoteId?: QuoteId): Promise<readonly CommerceEvent[]> {
    const rows = quoteId === undefined
      ? await this.sql<EventRow[]>`
          SELECT event_id, merchant_id, quote_id, type, payload, occurred_at, idempotency_key
          FROM opencommerce_events
          WHERE merchant_id = ${merchantId}
          ORDER BY event_sequence
        `
      : await this.sql<EventRow[]>`
          SELECT event_id, merchant_id, quote_id, type, payload, occurred_at, idempotency_key
          FROM opencommerce_events
          WHERE merchant_id = ${merchantId} AND quote_id = ${quoteId}
          ORDER BY event_sequence
        `;
    return rows.map((row) => eventFromRow(row, merchantId));
  }
}
