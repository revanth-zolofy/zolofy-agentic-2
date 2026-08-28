/**
 * ExternalAssertion v0 -- UNSTABLE.
 *
 * An ExternalAssertion is a self-contained record of a claim made by a
 * party outside the OpenCommerce authority layer (a provider MCP, an
 * upstream checkout system, a fulfilment service). It is NOT an authority
 * and it changes nothing in the resolver, pricing, quotes, or mandates.
 *
 * It is evidence: an immutable, content-addressed, tenant- and session-
 * bound snapshot of what an external system asserted, when it was
 * received, until when it is considered valid, and (optionally) which
 * earlier assertion it supersedes.
 *
 * v0 is deliberately minimal and has no vertical-specific fields. No
 * hospitality enums, no Swiggy enums: `payload` carries the external
 * system's own vocabulary and is hashed but never interpreted by core.
 */

export type ExternalAssertion = {
  readonly assertion_id: string;
  /** Tenant isolation: every accessor takes merchantId and every record
   *  carries it. A cross-tenant read cannot be expressed by omission. */
  readonly merchant_id: string;
  /** Session binding: the durable Commerce Session this assertion concerns. */
  readonly session_id: string;
  /** Opaque provider identifier. Core deliberately does not enumerate it. */
  readonly provider: string;
  /** Opaque provider claim kind. Core deliberately does not enumerate it. */
  readonly assertion_type: string;
  /** The external system's claim, canonicalized and hashed. Core never
   *  interprets this object. */
  readonly payload: Readonly<Record<string, unknown>>;
  /** `sha256:<64 lowercase hex>` over the canonical payload. */
  readonly payload_digest: string;
  /** Trusted Core observation time; supplied by the application boundary. */
  readonly received_at: string;
  /** Optional provider-originated observation time, distinct from Core receipt. */
  readonly provider_asserted_at?: string;
  /** Optional canonical ISO instant after which this assertion is no longer valid. */
  readonly valid_until?: string;
  /** When present, the assertion this one replaces. Never self-referential,
   *  and always an earlier assertion in the same tenant/session scope. */
  readonly supersedes_assertion_id?: string;
};
