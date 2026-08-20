import type { MandateRecord } from '../mandate/types.ts';
import type { MerchantId } from './contract-repository.ts';
import type { QuoteId } from './quote-repository.ts';
import type { SessionId } from './session-repository.ts';

export type MandateId = string;

export type MandateSummary = {
  readonly mandate_id: MandateId;
  readonly session_id: SessionId;
  readonly merchant_id: MerchantId;
  readonly quote_id: QuoteId;
  readonly status: MandateRecord['status'];
  readonly expires_at: string;
  readonly updated_at: string;
};

export interface MandateRepository {
  getMandate(merchantId: MerchantId, mandateId: MandateId): Promise<MandateRecord | null>;

  listMandates(merchantId: MerchantId): Promise<readonly MandateSummary[]>;

  getActiveMandateForSession(merchantId: MerchantId, sessionId: SessionId): Promise<MandateRecord | null>;

  getActiveMandateForQuote(merchantId: MerchantId, quoteId: QuoteId): Promise<MandateRecord | null>;

  putMandate(merchantId: MerchantId, mandate: MandateRecord): Promise<void>;

  transitionMandate(merchantId: MerchantId, mandate: MandateRecord): Promise<void>;
}
