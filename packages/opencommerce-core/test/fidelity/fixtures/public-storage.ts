/**
 * Merchant 1 (simple variable pricing): Public Storage, a real, publicly
 * traded self-storage operator. Every rate below is public marketing
 * information, published by the business for prospective customers to
 * self-quote — not customer or transaction data. No affiliation or
 * partnership implied.
 *
 * Facility: 1776 Blake Ave, Los Angeles, CA 90031.
 * Source: https://www.publicstorage.com/self-storage-ca-los-angeles/5x5-storage-units
 *         https://www.publicstorage.com/self-storage-ca-los-angeles/5x10-storage-units
 *         https://www.publicstorage.com/self-storage-ca-los-angeles/10x10-storage-units
 * Captured: 2026-08-16.
 *
 * Every case here is representable with Core's existing vocabulary: a rate
 * is a flat per-month Money value selected by two exact filters (unit size,
 * billing period) plus a second, always-applicable rule for the flat
 * one-time admin fee. No factor, no formula-guessing — the two real
 * published numbers (promotional vs. regular) are used verbatim as distinct
 * declared fields, not derived from one another.
 */

import { money } from '../../../src/money/index.ts';
import { SCHEMA_ID } from '../../../src/schema-id.ts';
import type { UnhashedContract } from '../../../src/contract/types.ts';
import type { BenchmarkCase, SourceRef } from '../harness.ts';

const SOURCE: SourceRef = {
  merchant: 'Public Storage — 1776 Blake Ave, Los Angeles, CA 90031',
  url: 'https://www.publicstorage.com/self-storage-ca-los-angeles/5x10-storage-units',
  capturedAt: '2026-08-16',
  note: 'Public marketing rate page; no customer/transaction data.',
};

type UnitRow = { readonly size: '5x5' | '5x10' | '10x10'; readonly promoMinor: number; readonly regularMinor: number };

const UNITS: readonly UnitRow[] = [
  { size: '5x5', promoMinor: 11_200, regularMinor: 18_600 },
  { size: '5x10', promoMinor: 11_700, regularMinor: 19_500 },
  { size: '10x10', promoMinor: 16_300, regularMinor: 27_100 },
];

const ADMIN_FEE_MINOR = 2_900;

function contract(): UnhashedContract {
  return {
    schema_version: SCHEMA_ID,
    contract_id: 'ctr_fidelity_public_storage',
    merchant_id: 'mrc_fidelity_public_storage',
    version: 1,
    status: 'draft',
    offerings: {
      types: [
        {
          key: 'storage_units',
          label: 'Storage Units',
          label_singular: 'Storage Unit',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'size_key', label: 'Size', type: 'select', options: ['5x5', '5x10', '10x10'], required: true },
            { key: 'period_key', label: 'Billing period', type: 'select', options: ['promotional', 'standard'], required: true },
            { key: 'monthly_rate', label: 'Monthly rate', type: 'money' },
          ],
          list_columns: ['name', 'size_key', 'period_key', 'monthly_rate'],
        },
        {
          key: 'fees',
          label: 'Fees',
          label_singular: 'Fee',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'amount', label: 'Amount', type: 'money' },
          ],
          list_columns: ['name', 'amount'],
        },
      ],
      items: [
        ...UNITS.flatMap((unit) => [
          {
            id: `off_${unit.size}_promo`,
            type: 'storage_units',
            active: true,
            values: {
              name: `${unit.size} Storage Unit — promotional rate`,
              size_key: unit.size,
              period_key: 'promotional' as const,
              monthly_rate: money('USD', unit.promoMinor),
            },
          },
          {
            id: `off_${unit.size}_standard`,
            type: 'storage_units',
            active: true,
            values: {
              name: `${unit.size} Storage Unit — standard rate`,
              size_key: unit.size,
              period_key: 'standard' as const,
              monthly_rate: money('USD', unit.regularMinor),
            },
          },
        ]),
        {
          id: 'off_admin_fee',
          type: 'fees',
          active: true,
          values: { name: 'One-time administrative fee', amount: money('USD', ADMIN_FEE_MINOR) },
        },
      ],
    },
    inputs: [
      { key: 'unit_size', label: 'Unit size', type: 'select', options: ['5x5', '5x10', '10x10'], required: true },
      { key: 'billing_period', label: 'Billing period', type: 'select', options: ['promotional', 'standard'], required: true },
    ],
    pricing: [
      { id: 'prc_monthly_rate', offering_type: 'storage_units', base_field: 'monthly_rate', unit_note: 'per month' },
      { id: 'prc_admin_fee', offering_type: 'fees', base_field: 'amount', unit_note: 'one-time' },
    ],
    rules: [
      { id: 'rul_size', type: 'filter_offerings', offering_type: 'storage_units', field: 'size_key', op: 'eq', input: 'unit_size' },
      { id: 'rul_period', type: 'filter_offerings', offering_type: 'storage_units', field: 'period_key', op: 'eq', input: 'billing_period' },
    ],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    quote_ttl: { seconds: 900 },
    metadata: { source: 'publicstorage.com' },
    trust: [],
    created_at: '2026-08-16T00:00:00.000Z',
  };
}

function representable(
  size: UnitRow['size'],
  period: 'promotional' | 'standard',
  rateMinor: number,
): BenchmarkCase {
  return {
    id: `public_storage_${size}_${period}`,
    sourceRef: SOURCE,
    scenario: `Quote a ${size} unit at the ${period} rate, including the one-time admin fee.`,
    commercialRules: `Published ${period} monthly rate for a ${size} unit ($${(rateMinor / 100).toFixed(2)}) plus the flat $${(ADMIN_FEE_MINOR / 100).toFixed(2)} one-time administrative fee applied to every rental.`,
    expectedTotalMinor: rateMinor + ADMIN_FEE_MINOR,
    expectedCurrency: 'USD',
    representable: true,
    contract: contract(),
    inputs: { unit_size: size, billing_period: period },
  };
}

export const publicStorageCases: readonly BenchmarkCase[] = [
  representable('5x5', 'promotional', 11_200),
  representable('5x10', 'promotional', 11_700),
  representable('10x10', 'promotional', 16_300),
  representable('5x10', 'standard', 19_500),
  representable('10x10', 'standard', 27_100),
];
