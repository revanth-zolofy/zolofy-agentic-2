import type { Money } from '../money/index.ts';

export type MandateStatus = 'active' | 'consumed' | 'expired' | 'revoked';

export const MANDATE_STATUSES: readonly MandateStatus[] = Object.freeze([
  'active',
  'consumed',
  'expired',
  'revoked',
]);

export type MandateBody = {
  readonly mandate_id: string;
  readonly session_id: string;
  readonly merchant_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly quote_id: string;
  readonly total: Money;
  readonly issued_at: string;
  readonly expires_at: string;
};

export type MandateRecord = {
  readonly body: MandateBody;
  readonly body_digest: string;
  readonly merchant_authorization: string;
  readonly status: MandateStatus;
  readonly created_at: string;
  readonly updated_at: string;
  readonly consumed_at?: string;
  readonly expired_at?: string;
  readonly revoked_at?: string;
};
