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
  type CommerceSession,
  type SessionRepository,
  type MandateRecord,
  type MandateRepository,
  type MandateSummary,
  type ExecutionAttempt,
  type ExecutionRepository,
  type ExternalAssertion,
  type ExternalAssertionRepository,
  verifyExternalAssertionDigest,
} from '../../../packages/opencommerce-core/src/index';
import type { MerchantLabDraftDocument } from '../_lib/draft-schema';
import {
  parseMerchantProfile,
  type MerchantProfileDocument,
} from '../_lib/merchant-profile';
import type { OpenCommerceQueryable } from './database';
import {
  loadStoredEvent,
  loadStoredExecution,
  loadStoredExternalAssertion,
  loadStoredMandate,
  loadStoredQuote,
  loadStoredSession,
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
  | 'SESSION_INVALID'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_CONTRACT_MISMATCH'
  | 'SESSION_QUOTE_MISMATCH'
  | 'SESSION_AUTHORIZATION_INVALID'
  | 'EXTERNAL_ASSERTION_CONFLICT'
  | 'EXTERNAL_ASSERTION_SUPERSESSION_INVALID'
  | 'MANDATE_INVALID'
  | 'MANDATE_NOT_FOUND'
  | 'MANDATE_IMMUTABLE'
  | 'MANDATE_ACTIVE_CONFLICT'
  | 'EXECUTION_INVALID'
  | 'EXECUTION_NOT_FOUND'
  | 'EXECUTION_IMMUTABLE'
  | 'EXECUTION_OPEN_CONFLICT'
  | 'EVENT_INVALID'
  | 'EVENT_ID_CONFLICT'
  | 'DRAFT_NOT_FOUND'
  | 'DRAFT_REVISION_CONFLICT'
  | 'DRAFT_ALREADY_OPEN'
  | 'MERCHANT_PROFILE_UNAVAILABLE'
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
type SessionRow = {
  readonly merchant_id: string;
  readonly session_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly intent_snapshot: string;
  readonly input_snapshot: unknown;
  readonly quote_id: string | null;
  readonly state: string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly document: unknown;
};
type SessionAuthorizationRow = {
  readonly authorization_grant_digest: string | null;
  readonly authorization_grant_expires_at: Date | string | null;
  readonly authorization_quote_id: string | null;
  readonly authorized_at: Date | string | null;
  readonly authorized_mandate_id: string | null;
};

export type SessionAuthorizationState = {
  readonly digest: string | null;
  readonly expires_at: string | null;
  readonly quote_id: string | null;
  readonly authorized_at: string | null;
  readonly authorized_mandate_id: string | null;
};

type EventRow = {
  readonly event_id: string;
  readonly merchant_id: string;
  readonly session_id: string | null;
  readonly quote_id: string | null;
  readonly mandate_id: string | null;
  readonly type: string;
  readonly payload: unknown;
  readonly occurred_at: Date | string;
  readonly idempotency_key: string;
};
type ExecutionRow = {
  readonly merchant_id: string;
  readonly execution_attempt_id: string;
  readonly session_id: string;
  readonly quote_id: string;
  readonly mandate_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly adapter_id: string;
  readonly currency: string;
  readonly total_amount_minor: number | string;
  readonly state: string;
  readonly provider_reference: string | null;
  readonly failure_code: string | null;
  readonly failure_reason: string | null;
  readonly reconcile_count: number;
  readonly document: unknown;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly succeeded_at: Date | string | null;
  readonly failed_at: Date | string | null;
  readonly in_doubt_at: Date | string | null;
};
type MandateRow = {
  readonly merchant_id: string;
  readonly mandate_id: string;
  readonly session_id: string;
  readonly quote_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly currency: string;
  readonly total_amount_minor: number | string;
  readonly body: unknown;
  readonly body_digest: string;
  readonly merchant_authorization: string;
  readonly status: string;
  readonly issued_at: Date | string;
  readonly expires_at: Date | string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly consumed_at: Date | string | null;
  readonly expired_at: Date | string | null;
  readonly revoked_at: Date | string | null;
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

export async function ensureMerchant(sql: OpenCommerceQueryable, merchantId: string): Promise<void> {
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

function sameSessionIdentity(left: CommerceSession, right: CommerceSession): boolean {
  return (
    left.session_id === right.session_id &&
    left.merchant_id === right.merchant_id &&
    left.contract_id === right.contract_id &&
    left.contract_version === right.contract_version &&
    left.contract_hash === right.contract_hash &&
    left.intent_snapshot === right.intent_snapshot &&
    left.created_at === right.created_at &&
    sameCanonical(left.input_snapshot, right.input_snapshot)
  );
}

function sessionFromRow(row: SessionRow, merchantId: string): CommerceSession {
  const projected = loadStoredSession({
    session_id: row.session_id,
    merchant_id: row.merchant_id,
    contract_id: row.contract_id,
    contract_version: row.contract_version,
    contract_hash: row.contract_hash,
    intent_snapshot: row.intent_snapshot,
    input_snapshot: row.input_snapshot,
    ...(row.quote_id === null ? {} : { quote_id: row.quote_id }),
    state: row.state,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  }, merchantId);
  if (!sameCanonical(projected, row.document)) {
    throw new PostgresRepositoryError(
      'STORAGE_CORRUPT',
      'Stored Session document differs from its projected columns',
    );
  }
  return projected;
}

export class PostgresSessionRepository implements SessionRepository {
  constructor(
    private readonly sql: OpenCommerceQueryable,
    private readonly contracts = new PostgresContractRepository(sql),
    private readonly quotes = new PostgresQuoteRepository(sql, contracts),
    private readonly lockReads = false,
  ) {}

  async getSession(merchantId: MerchantId, sessionId: string): Promise<CommerceSession | null> {
    const rows = this.lockReads
      ? await this.sql<SessionRow[]>`
          SELECT merchant_id, session_id, contract_id, contract_version, contract_hash,
                 intent_snapshot, input_snapshot, quote_id, state, created_at, updated_at, document
          FROM opencommerce_sessions
          WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
          LIMIT 1
          FOR UPDATE
        `
      : await this.sql<SessionRow[]>`
          SELECT merchant_id, session_id, contract_id, contract_version, contract_hash,
                 intent_snapshot, input_snapshot, quote_id, state, created_at, updated_at, document
          FROM opencommerce_sessions
          WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
          LIMIT 1
        `;
    return rows[0] === undefined ? null : sessionFromRow(rows[0], merchantId);
  }

  async createSession(merchantId: MerchantId, session: CommerceSession): Promise<void> {
    const candidate = loadStoredSession(session, merchantId);
    if (candidate.state !== 'resolving') {
      throw new PostgresRepositoryError('SESSION_INVALID', 'Session must be created in resolving state');
    }
    const bound = await this.contracts.getExactContractVersion(
      merchantId,
      candidate.contract_id,
      candidate.contract_version,
      candidate.contract_hash,
    );
    if (bound === null || bound.status !== 'published') {
      throw new PostgresRepositoryError(
        'SESSION_CONTRACT_MISMATCH',
        'Session does not bind to an exact published Contract version and hash',
      );
    }
    await ensureMerchant(this.sql, merchantId);
    await this.sql`
      INSERT INTO opencommerce_sessions (
        merchant_id,
        session_id,
        contract_id,
        contract_version,
        contract_hash,
        intent_snapshot,
        input_snapshot,
        quote_id,
        state,
        document,
        created_at,
        updated_at
      ) VALUES (
        ${merchantId},
        ${candidate.session_id},
        ${candidate.contract_id},
        ${candidate.contract_version},
        ${candidate.contract_hash},
        ${candidate.intent_snapshot},
        ${json(this.sql, candidate.input_snapshot)},
        null,
        ${candidate.state},
        ${json(this.sql, candidate)},
        ${candidate.created_at},
        ${candidate.updated_at}
      )
    `;
  }

  /**
   * The Session a Quote belongs to, if any. Used to correlate merchant-side
   * Quote operations onto the Session timeline, so a trace stays complete.
   *
   * A Quote links to at most one Session — enforced by the partial unique
   * index on (merchant_id, quote_id) in migration 0003.
   */
  async getSessionByQuote(merchantId: MerchantId, quoteId: QuoteId): Promise<CommerceSession | null> {
    const rows = await this.sql<SessionRow[]>`
      SELECT merchant_id, session_id, contract_id, contract_version, contract_hash,
             intent_snapshot, input_snapshot, quote_id, state, created_at, updated_at, document
      FROM opencommerce_sessions
      WHERE merchant_id = ${merchantId} AND quote_id = ${quoteId}
      LIMIT 1
    `;
    return rows[0] === undefined ? null : sessionFromRow(rows[0], merchantId);
  }

  /**
   * Arm the Session with a buyer authorization grant, bound to the exact Quote
   * the Session resolved to. Only the digest is written — the secret never
   * reaches this layer's storage.
   */
  async armSessionAuthorization(
    merchantId: MerchantId,
    sessionId: string,
    grant: {
      readonly digest: string;
      readonly expiresAt: string;
      readonly quoteId: string;
    },
  ): Promise<void> {
    const rows = await this.sql<{ readonly session_id: string }[]>`
      UPDATE opencommerce_sessions
      SET authorization_grant_digest = ${grant.digest},
          authorization_grant_expires_at = ${grant.expiresAt},
          authorization_quote_id = ${grant.quoteId}
      WHERE merchant_id = ${merchantId}
        AND session_id = ${sessionId}
        AND state = 'open'
        AND quote_id = ${grant.quoteId}
        AND authorization_grant_digest IS NULL
        AND authorized_at IS NULL
      RETURNING session_id
    `;
    if (rows[0] === undefined) {
      throw new PostgresRepositoryError(
        'SESSION_AUTHORIZATION_INVALID',
        'Session is not an open, unauthorized Session bound to this exact Quote',
      );
    }
  }

  /**
   * Read the armed grant under a row lock, so a concurrent redemption of the
   * same Session serializes behind this one rather than racing it.
   */
  async lockSessionAuthorization(
    merchantId: MerchantId,
    sessionId: string,
  ): Promise<SessionAuthorizationState | null> {
    const rows = await this.sql<SessionAuthorizationRow[]>`
      SELECT authorization_grant_digest,
             authorization_grant_expires_at,
             authorization_quote_id,
             authorized_at,
             authorized_mandate_id
      FROM opencommerce_sessions
      WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
      LIMIT 1
      FOR UPDATE
    `;
    const row = rows[0];
    if (row === undefined) return null;
    return {
      digest: row.authorization_grant_digest,
      expires_at: row.authorization_grant_expires_at === null
        ? null
        : new Date(row.authorization_grant_expires_at).toISOString(),
      quote_id: row.authorization_quote_id,
      authorized_at: row.authorized_at === null ? null : new Date(row.authorized_at).toISOString(),
      authorized_mandate_id: row.authorized_mandate_id,
    };
  }

  /**
   * Spend the grant: clear the digest and stamp the redemption, conditional on
   * the digest still being present. A caller that sees anything other than one
   * affected row lost the race and must fail closed.
   */
  async consumeSessionAuthorization(
    merchantId: MerchantId,
    sessionId: string,
    redemption: {
      readonly digest: string;
      readonly quoteId: string;
      readonly mandateId: string;
      readonly authorizedAt: string;
    },
  ): Promise<boolean> {
    const rows = await this.sql<{ readonly session_id: string }[]>`
      UPDATE opencommerce_sessions
      SET authorization_grant_digest = NULL,
          authorized_at = ${redemption.authorizedAt},
          authorized_mandate_id = ${redemption.mandateId}
      WHERE merchant_id = ${merchantId}
        AND session_id = ${sessionId}
        AND authorization_grant_digest = ${redemption.digest}
        AND authorization_quote_id = ${redemption.quoteId}
        AND authorized_at IS NULL
      RETURNING session_id
    `;
    return rows[0] !== undefined;
  }

  async completeSession(merchantId: MerchantId, session: CommerceSession): Promise<void> {
    const candidate = loadStoredSession(session, merchantId);
    if (candidate.state === 'resolving') {
      throw new PostgresRepositoryError('SESSION_INVALID', 'Session completion requires a terminal Sprint 1 state');
    }
    const rows = await this.sql<SessionRow[]>`
      SELECT merchant_id, session_id, contract_id, contract_version, contract_hash,
             intent_snapshot, input_snapshot, quote_id, state, created_at, updated_at, document
      FROM opencommerce_sessions
      WHERE merchant_id = ${merchantId} AND session_id = ${candidate.session_id}
      LIMIT 1
      FOR UPDATE
    `;
    if (rows[0] === undefined) {
      throw new PostgresRepositoryError('SESSION_NOT_FOUND', `Session "${candidate.session_id}" was not found`);
    }
    const previous = sessionFromRow(rows[0], merchantId);
    if (previous.state !== 'resolving' || !sameSessionIdentity(previous, candidate)) {
      throw new PostgresRepositoryError('SESSION_INVALID', 'Session immutable fields or transition are invalid');
    }
    if (candidate.quote_id !== undefined) {
      const quote = await this.quotes.getQuote(merchantId, candidate.quote_id);
      if (
        quote === null ||
        quote.contract_id !== candidate.contract_id ||
        quote.contract_version !== candidate.contract_version ||
        quote.contract_hash !== candidate.contract_hash
      ) {
        throw new PostgresRepositoryError(
          'SESSION_QUOTE_MISMATCH',
          'Session Quote link does not match the same exact Contract binding',
        );
      }
    }
    await this.sql`
      UPDATE opencommerce_sessions
      SET state = ${candidate.state},
          quote_id = ${candidate.quote_id ?? null},
          document = ${json(this.sql, candidate)},
          updated_at = ${candidate.updated_at}
      WHERE merchant_id = ${merchantId} AND session_id = ${candidate.session_id}
    `;
  }
}

function mandateFromRow(row: MandateRow, merchantId: string): MandateRecord {
  const projected = loadStoredMandate({
    body: row.body,
    body_digest: row.body_digest,
    merchant_authorization: row.merchant_authorization,
    status: row.status,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
    ...(row.consumed_at === null ? {} : { consumed_at: iso(row.consumed_at) }),
    ...(row.expired_at === null ? {} : { expired_at: iso(row.expired_at) }),
    ...(row.revoked_at === null ? {} : { revoked_at: iso(row.revoked_at) }),
  }, merchantId);
  if (
    projected.body.mandate_id !== row.mandate_id ||
    projected.body.session_id !== row.session_id ||
    projected.body.quote_id !== row.quote_id ||
    projected.body.contract_id !== row.contract_id ||
    projected.body.contract_version !== row.contract_version ||
    projected.body.contract_hash !== row.contract_hash ||
    projected.body.total.currency !== row.currency ||
    projected.body.total.amount_minor !== Number(row.total_amount_minor) ||
    projected.body.issued_at !== iso(row.issued_at) ||
    projected.body.expires_at !== iso(row.expires_at)
  ) {
    throw new PostgresRepositoryError(
      'STORAGE_CORRUPT',
      'Stored Mandate body differs from its projected columns',
    );
  }
  return projected;
}

function mandateSummary(mandate: MandateRecord): MandateSummary {
  return {
    mandate_id: mandate.body.mandate_id,
    merchant_id: mandate.body.merchant_id,
    session_id: mandate.body.session_id,
    quote_id: mandate.body.quote_id,
    status: mandate.status,
    expires_at: mandate.body.expires_at,
    updated_at: mandate.updated_at,
  };
}

export class PostgresMandateRepository implements MandateRepository {
  constructor(private readonly sql: OpenCommerceQueryable, private readonly lockReads = false) {}

  async getMandate(merchantId: MerchantId, mandateId: string): Promise<MandateRecord | null> {
    const rows = this.lockReads
      ? await this.sql<MandateRow[]>`
          SELECT merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
                 contract_hash, currency, total_amount_minor, body, body_digest,
                 merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
                 consumed_at, expired_at, revoked_at
          FROM opencommerce_mandates
          WHERE merchant_id = ${merchantId} AND mandate_id = ${mandateId}
          LIMIT 1
          FOR UPDATE
        `
      : await this.sql<MandateRow[]>`
          SELECT merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
                 contract_hash, currency, total_amount_minor, body, body_digest,
                 merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
                 consumed_at, expired_at, revoked_at
          FROM opencommerce_mandates
          WHERE merchant_id = ${merchantId} AND mandate_id = ${mandateId}
          LIMIT 1
        `;
    return rows[0] === undefined ? null : mandateFromRow(rows[0], merchantId);
  }

  async listMandates(merchantId: MerchantId): Promise<readonly MandateSummary[]> {
    const rows = await this.sql<MandateRow[]>`
      SELECT merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
             contract_hash, currency, total_amount_minor, body, body_digest,
             merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
             consumed_at, expired_at, revoked_at
      FROM opencommerce_mandates
      WHERE merchant_id = ${merchantId}
      ORDER BY created_at DESC, mandate_id
    `;
    return rows.map((row) => mandateSummary(mandateFromRow(row, merchantId)));
  }

  async getActiveMandateForSession(merchantId: MerchantId, sessionId: string): Promise<MandateRecord | null> {
    const rows = await this.sql<MandateRow[]>`
      SELECT merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
             contract_hash, currency, total_amount_minor, body, body_digest,
             merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
             consumed_at, expired_at, revoked_at
      FROM opencommerce_mandates
      WHERE merchant_id = ${merchantId} AND session_id = ${sessionId} AND status = 'active'
      LIMIT 1
      FOR UPDATE
    `;
    return rows[0] === undefined ? null : mandateFromRow(rows[0], merchantId);
  }

  async getActiveMandateForQuote(merchantId: MerchantId, quoteId: string): Promise<MandateRecord | null> {
    const rows = await this.sql<MandateRow[]>`
      SELECT merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
             contract_hash, currency, total_amount_minor, body, body_digest,
             merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
             consumed_at, expired_at, revoked_at
      FROM opencommerce_mandates
      WHERE merchant_id = ${merchantId} AND quote_id = ${quoteId} AND status = 'active'
      LIMIT 1
      FOR UPDATE
    `;
    return rows[0] === undefined ? null : mandateFromRow(rows[0], merchantId);
  }

  async putMandate(merchantId: MerchantId, mandate: MandateRecord): Promise<void> {
    const candidate = loadStoredMandate(mandate, merchantId);
    await ensureMerchant(this.sql, merchantId);
    try {
      await this.sql`
        INSERT INTO opencommerce_mandates (
          merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
          contract_hash, currency, total_amount_minor, body, body_digest,
          merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
          consumed_at, expired_at, revoked_at
        ) VALUES (
          ${merchantId}, ${candidate.body.mandate_id}, ${candidate.body.session_id},
          ${candidate.body.quote_id}, ${candidate.body.contract_id}, ${candidate.body.contract_version},
          ${candidate.body.contract_hash}, ${candidate.body.total.currency}, ${candidate.body.total.amount_minor},
          ${json(this.sql, candidate.body)}, ${candidate.body_digest}, ${candidate.merchant_authorization},
          ${candidate.status}, ${candidate.body.issued_at}, ${candidate.body.expires_at},
          ${candidate.created_at}, ${candidate.updated_at}, ${candidate.consumed_at ?? null},
          ${candidate.expired_at ?? null}, ${candidate.revoked_at ?? null}
        )
      `;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        throw new PostgresRepositoryError('MANDATE_ACTIVE_CONFLICT', 'Active Mandate uniqueness was violated');
      }
      throw error;
    }
  }

  async transitionMandate(merchantId: MerchantId, mandate: MandateRecord): Promise<void> {
    const candidate = loadStoredMandate(mandate, merchantId);
    const rows = await this.sql<MandateRow[]>`
      UPDATE opencommerce_mandates
      SET status = ${candidate.status},
          updated_at = ${candidate.updated_at},
          consumed_at = ${candidate.consumed_at ?? null},
          expired_at = ${candidate.expired_at ?? null},
          revoked_at = ${candidate.revoked_at ?? null}
      WHERE merchant_id = ${merchantId}
        AND mandate_id = ${candidate.body.mandate_id}
        AND status = 'active'
      RETURNING merchant_id, mandate_id, session_id, quote_id, contract_id, contract_version,
                contract_hash, currency, total_amount_minor, body, body_digest,
                merchant_authorization, status, issued_at, expires_at, created_at, updated_at,
                consumed_at, expired_at, revoked_at
    `;
    if (rows[0] === undefined) {
      throw new PostgresRepositoryError('MANDATE_IMMUTABLE', 'Mandate transition requires an active stored Mandate');
    }
    mandateFromRow(rows[0], merchantId);
  }
}

function executionFromRow(row: ExecutionRow, merchantId: string): ExecutionAttempt {
  const projected = loadStoredExecution(row.document, merchantId);
  if (
    projected.execution_attempt_id !== row.execution_attempt_id ||
    projected.merchant_id !== row.merchant_id ||
    projected.session_id !== row.session_id ||
    projected.quote_id !== row.quote_id ||
    projected.mandate_id !== row.mandate_id ||
    projected.contract_id !== row.contract_id ||
    projected.contract_version !== row.contract_version ||
    projected.contract_hash !== row.contract_hash ||
    projected.adapter_id !== row.adapter_id ||
    projected.total.currency !== row.currency ||
    projected.total.amount_minor !== Number(row.total_amount_minor) ||
    projected.state !== row.state ||
    projected.reconcile_count !== row.reconcile_count ||
    (projected.provider_reference ?? null) !== row.provider_reference ||
    (projected.failure_code ?? null) !== row.failure_code ||
    (projected.failure_reason ?? null) !== row.failure_reason ||
    projected.created_at !== iso(row.created_at) ||
    projected.updated_at !== iso(row.updated_at) ||
    (projected.succeeded_at ?? null) !== (row.succeeded_at === null ? null : iso(row.succeeded_at)) ||
    (projected.failed_at ?? null) !== (row.failed_at === null ? null : iso(row.failed_at)) ||
    (projected.in_doubt_at ?? null) !== (row.in_doubt_at === null ? null : iso(row.in_doubt_at))
  ) {
    throw new PostgresRepositoryError(
      'STORAGE_CORRUPT',
      'Stored ExecutionAttempt document differs from its projected columns',
    );
  }
  return projected;
}

export class PostgresExecutionRepository implements ExecutionRepository {
  constructor(private readonly sql: OpenCommerceQueryable, private readonly lockReads = false) {}

  async getExecution(merchantId: MerchantId, executionAttemptId: string): Promise<ExecutionAttempt | null> {
    const rows = this.lockReads
      ? await this.sql<ExecutionRow[]>`
          SELECT merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
                 contract_id, contract_version, contract_hash, adapter_id, currency,
                 total_amount_minor, state, provider_reference, failure_code, failure_reason,
                 reconcile_count, document, created_at, updated_at, succeeded_at, failed_at, in_doubt_at
          FROM opencommerce_executions
          WHERE merchant_id = ${merchantId} AND execution_attempt_id = ${executionAttemptId}
          LIMIT 1
          FOR UPDATE
        `
      : await this.sql<ExecutionRow[]>`
          SELECT merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
                 contract_id, contract_version, contract_hash, adapter_id, currency,
                 total_amount_minor, state, provider_reference, failure_code, failure_reason,
                 reconcile_count, document, created_at, updated_at, succeeded_at, failed_at, in_doubt_at
          FROM opencommerce_executions
          WHERE merchant_id = ${merchantId} AND execution_attempt_id = ${executionAttemptId}
          LIMIT 1
        `;
    return rows[0] === undefined ? null : executionFromRow(rows[0], merchantId);
  }

  async listSessionExecutions(merchantId: MerchantId, sessionId: string): Promise<readonly ExecutionAttempt[]> {
    const rows = await this.sql<ExecutionRow[]>`
      SELECT merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
             contract_id, contract_version, contract_hash, adapter_id, currency,
             total_amount_minor, state, provider_reference, failure_code, failure_reason,
             reconcile_count, document, created_at, updated_at, succeeded_at, failed_at, in_doubt_at
      FROM opencommerce_executions
      WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
      ORDER BY created_at, execution_attempt_id
    `;
    return rows.map((row) => executionFromRow(row, merchantId));
  }

  async getOpenExecutionForMandate(merchantId: MerchantId, mandateId: string): Promise<ExecutionAttempt | null> {
    // Always locked: this read is the gate a concurrent reservation must not pass.
    const rows = await this.sql<ExecutionRow[]>`
      SELECT merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
             contract_id, contract_version, contract_hash, adapter_id, currency,
             total_amount_minor, state, provider_reference, failure_code, failure_reason,
             reconcile_count, document, created_at, updated_at, succeeded_at, failed_at, in_doubt_at
      FROM opencommerce_executions
      WHERE merchant_id = ${merchantId}
        AND mandate_id = ${mandateId}
        AND state IN ('pending', 'in_doubt')
      LIMIT 1
      FOR UPDATE
    `;
    return rows[0] === undefined ? null : executionFromRow(rows[0], merchantId);
  }

  async putExecution(merchantId: MerchantId, attempt: ExecutionAttempt): Promise<void> {
    const candidate = loadStoredExecution(attempt, merchantId);
    if (candidate.state !== 'pending') {
      throw new PostgresRepositoryError('EXECUTION_INVALID', 'ExecutionAttempt must be inserted pending');
    }
    await ensureMerchant(this.sql, merchantId);
    try {
      await this.sql`
        INSERT INTO opencommerce_executions (
          merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
          contract_id, contract_version, contract_hash, adapter_id, currency,
          total_amount_minor, state, reconcile_count, document, created_at, updated_at
        ) VALUES (
          ${merchantId}, ${candidate.execution_attempt_id}, ${candidate.session_id},
          ${candidate.quote_id}, ${candidate.mandate_id}, ${candidate.contract_id},
          ${candidate.contract_version}, ${candidate.contract_hash}, ${candidate.adapter_id},
          ${candidate.total.currency}, ${candidate.total.amount_minor}, ${candidate.state},
          ${candidate.reconcile_count}, ${json(this.sql, candidate)},
          ${candidate.created_at}, ${candidate.updated_at}
        )
      `;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        throw new PostgresRepositoryError(
          'EXECUTION_OPEN_CONFLICT',
          'An open ExecutionAttempt already exists for this Mandate',
        );
      }
      throw error;
    }
  }

  async transitionExecution(merchantId: MerchantId, attempt: ExecutionAttempt): Promise<void> {
    const candidate = loadStoredExecution(attempt, merchantId);
    // Compare-and-set against the open states only: a terminal row never moves.
    const rows = await this.sql<ExecutionRow[]>`
      UPDATE opencommerce_executions
      SET state = ${candidate.state},
          provider_reference = ${candidate.provider_reference ?? null},
          failure_code = ${candidate.failure_code ?? null},
          failure_reason = ${candidate.failure_reason ?? null},
          reconcile_count = ${candidate.reconcile_count},
          document = ${json(this.sql, candidate)},
          updated_at = ${candidate.updated_at},
          succeeded_at = ${candidate.succeeded_at ?? null},
          failed_at = ${candidate.failed_at ?? null},
          in_doubt_at = ${candidate.in_doubt_at ?? null}
      WHERE merchant_id = ${merchantId}
        AND execution_attempt_id = ${candidate.execution_attempt_id}
        AND state IN ('pending', 'in_doubt')
      RETURNING merchant_id, execution_attempt_id, session_id, quote_id, mandate_id,
                contract_id, contract_version, contract_hash, adapter_id, currency,
                total_amount_minor, state, provider_reference, failure_code, failure_reason,
                reconcile_count, document, created_at, updated_at, succeeded_at, failed_at, in_doubt_at
    `;
    if (rows[0] === undefined) {
      throw new PostgresRepositoryError(
        'EXECUTION_IMMUTABLE',
        'ExecutionAttempt transition requires a stored open attempt',
      );
    }
    executionFromRow(rows[0], merchantId);
  }
}

function eventFromRow(row: EventRow, merchantId: string): CommerceEvent {
  return loadStoredEvent({
    event_id: row.event_id,
    merchant_id: row.merchant_id,
    ...(row.session_id === null ? {} : { session_id: row.session_id }),
    ...(row.quote_id === null ? {} : { quote_id: row.quote_id }),
    ...(row.mandate_id === null ? {} : { mandate_id: row.mandate_id }),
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
          session_id,
          quote_id,
          mandate_id,
          type,
          payload,
          occurred_at,
          idempotency_key
        ) VALUES (
          ${merchantId},
          ${candidate.event_id},
          ${candidate.session_id ?? null},
          ${candidate.quote_id ?? null},
          ${candidate.mandate_id ?? null},
          ${candidate.type},
          ${json(this.sql, candidate.payload)},
          ${candidate.occurred_at},
          ${idempotencyKey}
        )
        ON CONFLICT (merchant_id, idempotency_key) DO NOTHING
        RETURNING event_id, merchant_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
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
      SELECT event_id, merchant_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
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
          SELECT event_id, merchant_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
          FROM opencommerce_events
          WHERE merchant_id = ${merchantId}
          ORDER BY event_sequence
        `
      : await this.sql<EventRow[]>`
          SELECT event_id, merchant_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
          FROM opencommerce_events
          WHERE merchant_id = ${merchantId} AND quote_id = ${quoteId}
          ORDER BY event_sequence
        `;
    return rows.map((row) => eventFromRow(row, merchantId));
  }

  async listSessionEvents(merchantId: MerchantId, sessionId: string): Promise<readonly CommerceEvent[]> {
    const rows = await this.sql<EventRow[]>`
      SELECT event_id, merchant_id, session_id, quote_id, mandate_id, type, payload, occurred_at, idempotency_key
      FROM opencommerce_events
      WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
      ORDER BY event_sequence
    `;
    return rows.map((row) => eventFromRow(row, merchantId));
  }
}

/* ------------------------------------------------------------------ */
/*  Merchant Lab authoring drafts.                                     */
/*                                                                     */
/*  Deliberately NOT a Core domain repository: a draft carries no       */
/*  runtime authority, so it does not implement one of Core's ports and */
/*  is never touched by OpenCommerceService. It becomes commerce only   */
/*  by being compiled and published into a real, immutable Contract     */
/*  row through PostgresContractRepository -- the same repository and   */
/*  the same publish() method every other publication path already      */
/*  uses.                                                                */
/* ------------------------------------------------------------------ */

export type MerchantLabDraftStatus = 'open' | 'published' | 'abandoned';

export type MerchantLabDraftRecord = {
  readonly merchant_id: string;
  readonly draft_id: string;
  readonly contract_id: string;
  readonly base_version: number | null;
  readonly base_contract_hash: string | null;
  readonly document: MerchantLabDraftDocument;
  readonly revision: number;
  readonly status: MerchantLabDraftStatus;
  readonly published_version: number | null;
  readonly published_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
};

type DraftRow = {
  readonly merchant_id: string;
  readonly draft_id: string;
  readonly contract_id: string;
  readonly base_version: number | null;
  readonly base_contract_hash: string | null;
  readonly document: unknown;
  readonly revision: number;
  readonly status: string;
  readonly published_version: number | null;
  readonly published_at: Date | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
};

function isoOrNull(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function draftFromRow(row: DraftRow): MerchantLabDraftRecord {
  return {
    merchant_id: row.merchant_id,
    draft_id: row.draft_id,
    contract_id: row.contract_id,
    base_version: row.base_version,
    base_contract_hash: row.base_contract_hash,
    document: row.document as MerchantLabDraftDocument,
    revision: row.revision,
    status: row.status as MerchantLabDraftStatus,
    published_version: row.published_version,
    published_at: isoOrNull(row.published_at),
    created_at: isoOrNull(row.created_at) as string,
    updated_at: isoOrNull(row.updated_at) as string,
  };
}


export class PostgresMerchantLabDraftRepository {
  constructor(private readonly sql: OpenCommerceQueryable) {}

  /** The single OPEN draft for this contract lineage, if one exists. */
  async getOpenDraft(merchantId: string, contractId: string): Promise<MerchantLabDraftRecord | null> {
    const rows = await this.sql<DraftRow[]>`
      SELECT *
      FROM opencommerce_merchant_lab_drafts
      WHERE merchant_id = ${merchantId} AND contract_id = ${contractId} AND status = 'open'
      LIMIT 1
    `;
    return rows[0] === undefined ? null : draftFromRow(rows[0]);
  }

  async getDraftById(merchantId: string, draftId: string): Promise<MerchantLabDraftRecord | null> {
    const rows = await this.sql<DraftRow[]>`
      SELECT *
      FROM opencommerce_merchant_lab_drafts
      WHERE merchant_id = ${merchantId} AND draft_id = ${draftId}
      LIMIT 1
    `;
    return rows[0] === undefined ? null : draftFromRow(rows[0]);
  }

  /** Locks the row for the duration of the enclosing transaction. Used by
   *  publish, which must not race a concurrent save of the same draft. */
  async getDraftByIdForUpdate(merchantId: string, draftId: string): Promise<MerchantLabDraftRecord | null> {
    const rows = await this.sql<DraftRow[]>`
      SELECT *
      FROM opencommerce_merchant_lab_drafts
      WHERE merchant_id = ${merchantId} AND draft_id = ${draftId}
      LIMIT 1
      FOR UPDATE
    `;
    return rows[0] === undefined ? null : draftFromRow(rows[0]);
  }

  /**
   * Create a new OPEN draft. If another open draft already exists for this
   * contract lineage (the partial unique index), that existing draft is
   * returned instead of erroring -- creating a draft is idempotent from the
   * caller's point of view: "give me the open draft for this contract",
   * creating one only if none exists yet.
   */
  async createDraft(input: {
    readonly merchantId: string;
    readonly draftId: string;
    readonly contractId: string;
    readonly baseVersion: number | null;
    readonly baseContractHash: string | null;
    readonly document: MerchantLabDraftDocument;
  }): Promise<MerchantLabDraftRecord> {
    await ensureMerchant(this.sql, input.merchantId);
    const inserted = await this.sql<DraftRow[]>`
      INSERT INTO opencommerce_merchant_lab_drafts (
        merchant_id, draft_id, contract_id, base_version, base_contract_hash, document
      ) VALUES (
        ${input.merchantId}, ${input.draftId}, ${input.contractId},
        ${input.baseVersion}, ${input.baseContractHash}, ${json(this.sql, input.document)}
      )
      ON CONFLICT (merchant_id, contract_id) WHERE status = 'open' DO NOTHING
      RETURNING *
    `;
    if (inserted[0] !== undefined) return draftFromRow(inserted[0]);
    const existing = await this.getOpenDraft(input.merchantId, input.contractId);
    if (existing === null) {
      throw new PostgresRepositoryError('DRAFT_ALREADY_OPEN', 'Draft creation conflicted but no open draft was found');
    }
    return existing;
  }

  /**
   * Optimistic-concurrency save. Fails closed with `DRAFT_REVISION_CONFLICT`
   * if `expectedRevision` does not match the row's current revision -- two
   * browser tabs can never silently overwrite one another's edits, because
   * only the tab whose expected revision is still current can win.
   */
  async saveDraft(input: {
    readonly merchantId: string;
    readonly draftId: string;
    readonly expectedRevision: number;
    readonly document: MerchantLabDraftDocument;
  }): Promise<MerchantLabDraftRecord> {
    const updated = await this.sql<DraftRow[]>`
      UPDATE opencommerce_merchant_lab_drafts
      SET document = ${json(this.sql, input.document)},
          revision = revision + 1,
          updated_at = now()
      WHERE merchant_id = ${input.merchantId}
        AND draft_id = ${input.draftId}
        AND revision = ${input.expectedRevision}
        AND status = 'open'
      RETURNING *
    `;
    if (updated[0] !== undefined) return draftFromRow(updated[0]);

    const current = await this.getDraftById(input.merchantId, input.draftId);
    if (current === null) {
      throw new PostgresRepositoryError('DRAFT_NOT_FOUND', `Draft "${input.draftId}" was not found`);
    }
    if (current.status !== 'open') {
      throw new PostgresRepositoryError('DRAFT_REVISION_CONFLICT', 'This draft is no longer open for editing', {
        status: current.status,
      });
    }
    throw new PostgresRepositoryError(
      'DRAFT_REVISION_CONFLICT',
      'This draft changed elsewhere. Reload before saving.',
      { expectedRevision: input.expectedRevision, currentRevision: current.revision },
    );
  }

  /** Marks a draft as consumed by a successful publish. Called only from
   *  inside the same transaction that publishes the compiled contract. */
  async markPublished(input: {
    readonly merchantId: string;
    readonly draftId: string;
    readonly expectedRevision: number;
    readonly publishedVersion: number;
    readonly publishedAt: string;
  }): Promise<MerchantLabDraftRecord> {
    const updated = await this.sql<DraftRow[]>`
      UPDATE opencommerce_merchant_lab_drafts
      SET status = 'published',
          published_version = ${input.publishedVersion},
          published_at = ${input.publishedAt},
          updated_at = now()
      WHERE merchant_id = ${input.merchantId}
        AND draft_id = ${input.draftId}
        AND revision = ${input.expectedRevision}
        AND status = 'open'
      RETURNING *
    `;
    if (updated[0] === undefined) {
      throw new PostgresRepositoryError(
        'DRAFT_REVISION_CONFLICT',
        'This draft changed elsewhere. Reload before publishing.',
      );
    }
    return draftFromRow(updated[0]);
  }
}

/* ------------------------------------------------------------------ */
/*  MERCHANT BUSINESS PROFILE — presentation, stored beside commerce   */
/*  rather than inside it.                                             */
/*                                                                     */
/*  Like the draft repository above, this implements none of Core's    */
/*  ports and is never reachable from OpenCommerceService. Nothing it  */
/*  stores can enter a Contract, a Quote, a Mandate or a hash: the     */
/*  only consumer is a rendering surface. That separation is the whole */
/*  point -- see app/opencommerce/_lib/merchant-profile.ts.            */
/* ------------------------------------------------------------------ */

export type MerchantProfileRecord = {
  readonly merchant_id: string;
  readonly document: MerchantProfileDocument;
  readonly revision: number;
  readonly created_at: string;
  readonly updated_at: string;
};

type ProfileRow = {
  readonly merchant_id: string;
  readonly document: unknown;
  readonly revision: number;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
};

function profileFromRow(row: ProfileRow): MerchantProfileRecord {
  return {
    merchant_id: row.merchant_id,
    /* Re-parsed on the way out, not trusted as stored. A row written by an
     * older build, or by hand, still yields a document this shape. */
    document: parseMerchantProfile(row.document),
    revision: row.revision,
    created_at: isoOrNull(row.created_at) as string,
    updated_at: isoOrNull(row.updated_at) as string,
  };
}

export class PostgresMerchantProfileRepository {
  constructor(private readonly sql: OpenCommerceQueryable) {}

  /** The merchant's profile, or null if they have never had one. Pure read:
   *  safe on the public buyer path, where nothing may create a row. */
  async getProfile(merchantId: string): Promise<MerchantProfileRecord | null> {
    const rows = await this.sql<ProfileRow[]>`
      SELECT *
      FROM opencommerce_merchant_profiles
      WHERE merchant_id = ${merchantId}
      LIMIT 1
    `;
    return rows[0] === undefined ? null : profileFromRow(rows[0]);
  }

  /**
   * Create the profile row if it does not exist yet, returning whatever
   * ends up being current. Idempotent, and safe against a concurrent
   * create: the loser of the race gets the winner's row rather than an
   * error, because both callers wanted the same thing.
   */
  async ensureProfile(
    merchantId: string,
    initial: MerchantProfileDocument,
  ): Promise<MerchantProfileRecord> {
    await ensureMerchant(this.sql, merchantId);
    const inserted = await this.sql<ProfileRow[]>`
      INSERT INTO opencommerce_merchant_profiles (merchant_id, document)
      VALUES (${merchantId}, ${json(this.sql, parseMerchantProfile(initial))})
      ON CONFLICT (merchant_id) DO NOTHING
      RETURNING *
    `;
    if (inserted[0] !== undefined) return profileFromRow(inserted[0]);
    const existing = await this.getProfile(merchantId);
    if (existing === null) {
      throw new PostgresRepositoryError(
        'MERCHANT_PROFILE_UNAVAILABLE',
        'Profile creation conflicted but no profile row was found',
      );
    }
    return existing;
  }

  /**
   * Replace the whole profile.
   *
   * Last write wins, deliberately. A draft carries optimistic concurrency
   * because two tabs racing on pricing rules can silently destroy work; a
   * profile is a handful of presentation fields a single merchant edits in
   * one place, and failing their save to protect a logo URL would be the
   * wrong trade.
   */
  async saveProfile(input: {
    readonly merchantId: string;
    readonly document: MerchantProfileDocument;
  }): Promise<MerchantProfileRecord> {
    await ensureMerchant(this.sql, input.merchantId);
    const document = parseMerchantProfile(input.document);
    const rows = await this.sql<ProfileRow[]>`
      INSERT INTO opencommerce_merchant_profiles (merchant_id, document)
      VALUES (${input.merchantId}, ${json(this.sql, document)})
      ON CONFLICT (merchant_id) DO UPDATE
        SET document = EXCLUDED.document,
            revision = opencommerce_merchant_profiles.revision + 1,
            updated_at = now()
      RETURNING *
    `;
    if (rows[0] === undefined) {
      throw new PostgresRepositoryError('MERCHANT_PROFILE_UNAVAILABLE', 'Profile save returned no row');
    }
    return profileFromRow(rows[0]);
  }
}

type ExternalAssertionRow = {
  readonly merchant_id: string;
  readonly assertion_id: string;
  readonly session_id: string;
  readonly provider: string;
  readonly assertion_type: string;
  readonly payload: unknown;
  readonly payload_digest: string;
  readonly received_at: Date | string;
  readonly provider_asserted_at: Date | string | null;
  readonly valid_until: Date | string | null;
  readonly supersedes_assertion_id: string | null;
};

function externalAssertionFromRow(
  row: ExternalAssertionRow,
  merchantId: string,
): ExternalAssertion {
  const projected = loadStoredExternalAssertion({
    assertion_id: row.assertion_id,
    merchant_id: row.merchant_id,
    session_id: row.session_id,
    provider: row.provider,
    assertion_type: row.assertion_type,
    payload: row.payload,
    payload_digest: row.payload_digest,
    received_at: iso(row.received_at),
    ...(row.provider_asserted_at === null
      ? {}
      : { provider_asserted_at: iso(row.provider_asserted_at) }),
    ...(row.valid_until === null ? {} : { valid_until: iso(row.valid_until) }),
    ...(row.supersedes_assertion_id === null
      ? {}
      : { supersedes_assertion_id: row.supersedes_assertion_id }),
  }, merchantId);
  return projected;
}

export class PostgresExternalAssertionRepository implements ExternalAssertionRepository {
  constructor(private readonly sql: OpenCommerceQueryable) {}

  async putAssertion(
    merchantId: MerchantId,
    assertion: ExternalAssertion,
  ): Promise<ExternalAssertion> {
    const candidate = loadStoredExternalAssertion(assertion, merchantId);
    if (!(await verifyExternalAssertionDigest(candidate))) {
      throw new PostgresRepositoryError(
        'STORAGE_CORRUPT',
        'ExternalAssertion payload does not match its declared digest',
      );
    }
    if (candidate.supersedes_assertion_id !== undefined) {
      const superseded = await this.getAssertion(merchantId, candidate.supersedes_assertion_id);
      if (superseded === null || superseded.session_id !== candidate.session_id) {
        throw new PostgresRepositoryError(
          'EXTERNAL_ASSERTION_SUPERSESSION_INVALID',
          'supersedes_assertion_id must reference an assertion in the same merchant and Session',
        );
      }
    }
    await ensureMerchant(this.sql, merchantId);
    const rows = await this.sql<ExternalAssertionRow[]>`
      INSERT INTO opencommerce_external_assertions (
        merchant_id, assertion_id, session_id, provider, assertion_type, payload,
        payload_digest, received_at, provider_asserted_at, valid_until, supersedes_assertion_id
      ) VALUES (
        ${merchantId}, ${candidate.assertion_id}, ${candidate.session_id},
        ${candidate.provider}, ${candidate.assertion_type}, ${json(this.sql, candidate.payload)},
        ${candidate.payload_digest}, ${candidate.received_at},
        ${candidate.provider_asserted_at ?? null}, ${candidate.valid_until ?? null},
        ${candidate.supersedes_assertion_id ?? null}
      )
      ON CONFLICT (merchant_id, assertion_id) DO NOTHING
      RETURNING merchant_id, assertion_id, session_id, provider, assertion_type, payload,
                payload_digest, received_at, provider_asserted_at, valid_until, supersedes_assertion_id
    `;
    if (rows[0] !== undefined) return externalAssertionFromRow(rows[0], merchantId);
    const existing = await this.getAssertion(merchantId, candidate.assertion_id);
    if (existing === null) {
      throw new PostgresRepositoryError(
        'STORAGE_CORRUPT',
        'ExternalAssertion insert conflicted but no stored record was found',
      );
    }
    if (canonicalize(existing) !== canonicalize(candidate)) {
      throw new PostgresRepositoryError(
        'EXTERNAL_ASSERTION_CONFLICT',
        'assertion_id is already bound to different immutable ExternalAssertion contents',
      );
    }
    return existing;
  }

  async getAssertion(
    merchantId: MerchantId,
    assertionId: string,
  ): Promise<ExternalAssertion | null> {
    const rows = await this.sql<ExternalAssertionRow[]>`
      SELECT merchant_id, assertion_id, session_id, provider, assertion_type, payload, payload_digest,
             received_at, provider_asserted_at, valid_until, supersedes_assertion_id
      FROM opencommerce_external_assertions
      WHERE merchant_id = ${merchantId} AND assertion_id = ${assertionId}
      LIMIT 1
    `;
    return rows[0] === undefined ? null : externalAssertionFromRow(rows[0], merchantId);
  }

  async listSessionAssertions(
    merchantId: MerchantId,
    sessionId: string,
  ): Promise<readonly ExternalAssertion[]> {
    const rows = await this.sql<ExternalAssertionRow[]>`
      SELECT merchant_id, assertion_id, session_id, provider, assertion_type, payload, payload_digest,
             received_at, provider_asserted_at, valid_until, supersedes_assertion_id
      FROM opencommerce_external_assertions
      WHERE merchant_id = ${merchantId} AND session_id = ${sessionId}
      ORDER BY received_at, assertion_id
    `;
    return rows.map((row) => externalAssertionFromRow(row, merchantId));
  }
}
