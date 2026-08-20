import type { CommerceSession } from '../session/types.ts';
import type { MerchantId } from './contract-repository.ts';

export type SessionId = string;

export interface SessionRepository {
  getSession(merchantId: MerchantId, sessionId: SessionId): Promise<CommerceSession | null>;

  createSession(merchantId: MerchantId, session: CommerceSession): Promise<void>;

  completeSession(merchantId: MerchantId, session: CommerceSession): Promise<void>;
}
