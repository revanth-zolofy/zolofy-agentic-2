/**
 * Schema identity for the Commerce Contract.
 *
 * v0 is EXPLICITLY UNSTABLE. Any field may change without a migration path
 * before v1. Consumers must pin the exact schema id and reject mismatches.
 */

export const SCHEMA_ID = 'opencommerce.contract/v0';
export type SchemaId = typeof SCHEMA_ID;

/** Stability marker surfaced in docs and diagnostics. */
export const CORE_STABILITY = 'unstable';
