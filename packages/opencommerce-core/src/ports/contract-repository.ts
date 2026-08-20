/**
 * Contract persistence port — interface only. No implementation ships in
 * core, and core never performs I/O.
 *
 * Tenant isolation is structural: every method takes `merchantId` as its
 * first argument, so it is not possible to express a cross-tenant read by
 * forgetting a filter. `getContract(contractId)` cannot be written.
 */

import type { CommerceContractV0 } from '../contract/types.ts';

export type MerchantId = string;
export type ContractId = string;

export type ContractSummary = {
  readonly contract_id: ContractId;
  readonly merchant_id: MerchantId;
  readonly version: number;
  readonly status: CommerceContractV0['status'];
  readonly contract_hash: string;
  readonly created_at: string;
};

export interface ContractRepository {
  getContract(
    merchantId: MerchantId,
    contractId: ContractId,
  ): Promise<CommerceContractV0 | null>;

  listContracts(merchantId: MerchantId): Promise<readonly ContractSummary[]>;

  /** The contract currently serving buyers for this merchant, if any. */
  getPublishedContract(merchantId: MerchantId): Promise<CommerceContractV0 | null>;

  /** Exact stored version/hash binding, used by durable derived objects. */
  getExactContractVersion(
    merchantId: MerchantId,
    contractId: ContractId,
    version: number,
    contractHash: string,
  ): Promise<CommerceContractV0 | null>;

  putDraft(merchantId: MerchantId, contract: CommerceContractV0): Promise<void>;

  /**
   * Implementations MUST re-run the publication gate; the interface cannot
   * enforce authority on its own.
   */
  publish(merchantId: MerchantId, contractId: ContractId): Promise<CommerceContractV0>;
}
