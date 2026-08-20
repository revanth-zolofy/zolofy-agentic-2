import type { RawInputs } from '../resolver/types.ts';

export type CommerceSessionState = 'resolving' | 'open' | 'needs_input' | 'unresolvable';

export type CommerceSession = {
  readonly session_id: string;
  readonly merchant_id: string;
  readonly contract_id: string;
  readonly contract_version: number;
  readonly contract_hash: string;
  readonly intent_snapshot: string;
  readonly input_snapshot: RawInputs;
  readonly quote_id?: string;
  readonly state: CommerceSessionState;
  readonly created_at: string;
  readonly updated_at: string;
};

export const COMMERCE_SESSION_STATES: readonly CommerceSessionState[] = Object.freeze([
  'resolving',
  'open',
  'needs_input',
  'unresolvable',
]);
