/**
 * Merchant 3 (date/season-sensitive): Heritage Inn, a real independent inn
 * in Cape May, NJ. Every rate below is from the inn's own published 2026
 * rate schedule — not customer or transaction data. No affiliation implied.
 *
 * Source: https://www.heritageinncapemay.com/rates
 * Captured: 2026-08-16.
 *
 * Four of five cases are structural gaps: the inn's real nightly rate for
 * every room depends on which of eight published date ranges the stay falls
 * in, and Core's Contract vocabulary has no `date` input type anywhere —
 * not a missing feature, an absent type — so there is no way to determine
 * which of the published rates applies from a check-in date at all, not
 * even approximately. Faking it with a `select` input for "season name"
 * would require the buyer/agent to already know which season a date falls
 * in — exactly the merchant-authoritative determination that's missing —
 * so no contract is authored for those cases; see `gap.detail`.
 *
 * The fifth case deliberately does NOT select a season — it hard-codes one
 * already-known real published rate as the contract's only room rate, to
 * isolate and prove the surrounding composition (nights multiplier, additive
 * per-person fee, boolean-gated weekend surcharge) works correctly on its
 * own. It does not claim to solve, or even touch, the date/season gap.
 */

import { money } from '../../../src/money/index.ts';
import { SCHEMA_ID } from '../../../src/schema-id.ts';
import type { UnhashedContract } from '../../../src/contract/types.ts';
import type { BenchmarkCase, SourceRef } from '../harness.ts';

const SOURCE: SourceRef = {
  merchant: 'Heritage Inn, Cape May, NJ',
  url: 'https://www.heritageinncapemay.com/rates',
  capturedAt: '2026-08-16',
  note: 'Public 2026 rate schedule; no customer/transaction data.',
};

const DATE_RANGE_GAP = {
  missingPrimitive: 'date_range_pricing',
  detail:
    'InputType and FieldType have no `date` variant anywhere in the Contract vocabulary (InputType = integer | '
    + 'select | boolean | text; FieldType = text | textarea | number | money | select | boolean | tags). The real '
    + 'nightly rate for every room here depends on which of 8 published check-in date ranges the stay falls in. '
    + 'There is no primitive to accept a date, and no rule mechanism to compare a date against a range and select '
    + 'the matching rate — this is not a rule-authoring gap, it is an absent type in the type system.',
} as const;

function gapCase(
  id: string,
  scenario: string,
  commercialRules: string,
  expectedTotalMinor: number,
): BenchmarkCase {
  return {
    id,
    sourceRef: SOURCE,
    scenario,
    commercialRules,
    expectedTotalMinor,
    expectedCurrency: 'USD',
    representable: false,
    gap: DATE_RANGE_GAP,
  };
}

/** Isolated-mechanism contract: one hard-coded rate, no season selection at all. */
function isolatedMechanismContract(): UnhashedContract {
  return {
    schema_version: SCHEMA_ID,
    contract_id: 'ctr_fidelity_heritage_inn_isolated',
    merchant_id: 'mrc_fidelity_heritage_inn',
    version: 1,
    status: 'draft',
    offerings: {
      types: [
        {
          key: 'rooms',
          label: 'Rooms',
          label_singular: 'Room',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'nightly_rate', label: 'Nightly rate', type: 'money' },
          ],
          list_columns: ['name', 'nightly_rate'],
        },
        // Each fee gets its own offering type with exactly one item.
        // `filter_offerings`/`enable_when` rules accumulate across every
        // PricingRule that shares an `offering_type`, so two rules narrowing
        // the same shared type to different single items would collide. One
        // type per fee avoids that entirely (sole_match is automatic for a
        // single item).
        {
          key: 'fee_extra_person',
          label: 'Extra Person Fee',
          label_singular: 'Extra Person Fee',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'amount', label: 'Amount', type: 'money' }],
          list_columns: ['name', 'amount'],
        },
        {
          key: 'fee_weekend_surcharge',
          label: 'Weekend Surcharge',
          label_singular: 'Weekend Surcharge',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'amount', label: 'Amount', type: 'money' }],
          list_columns: ['name', 'amount'],
        },
      ],
      items: [
        // Breezeway's real published June 5-25 rate, used here as an already-known
        // constant — this contract does not select a season from a date.
        { id: 'off_breezeway', type: 'rooms', active: true, values: { name: 'Breezeway', nightly_rate: money('USD', 24_500) } },
        { id: 'off_fee_extra_person', type: 'fee_extra_person', active: true, values: { name: 'Additional person', amount: money('USD', 2_000) } },
        { id: 'off_fee_weekend', type: 'fee_weekend_surcharge', active: true, values: { name: 'Weekend surcharge', amount: money('USD', 2_000) } },
      ],
    },
    inputs: [
      { key: 'nights', label: 'Nights', type: 'integer', required: true, min: 1, max: 30 },
      { key: 'extra_persons', label: 'Extra persons', type: 'integer', min: 0, max: 10, default: 0 },
      { key: 'is_weekend', label: 'Weekend stay', type: 'boolean', default: false },
    ],
    pricing: [
      { id: 'prc_room_rate', offering_type: 'rooms', base_field: 'nightly_rate', quantity_inputs: ['nights'], unit_note: 'per night' },
      { id: 'prc_extra_person_fee', offering_type: 'fee_extra_person', base_field: 'amount', quantity_inputs: ['extra_persons'], unit_note: 'per extra person, per night' },
      { id: 'prc_weekend_surcharge', offering_type: 'fee_weekend_surcharge', base_field: 'amount', unit_note: 'flat weekend surcharge' },
    ],
    rules: [
      { id: 'rul_fee_weekend_enabled', type: 'enable_when', offering_type: 'fee_weekend_surcharge', input: 'is_weekend' },
    ],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    quote_ttl: { seconds: 900 },
    metadata: { source: 'heritageinncapemay.com' },
    trust: [],
    created_at: '2026-08-16T00:00:00.000Z',
  };
}

export const heritageInnCases: readonly BenchmarkCase[] = [
  gapCase(
    'heritage_inn_breezeway_sept_shoulder',
    'Breezeway, 1 night, Sept 25 - Nov 1 date range, base occupancy, weekday.',
    'Published Breezeway rate for the Sept 25 - Nov 1 range: $210.00/night. No extra persons, no weekend surcharge.',
    21_000,
  ),
  gapCase(
    'heritage_inn_superior_king_july_peak_weekend',
    'Superior King, 1 night, July 7-12 date range, weekend.',
    'Published Superior King rate for the July 7-12 range: $395.00/night, plus the $20.00 flat weekend surcharge.',
    41_500,
  ),
  gapCase(
    'heritage_inn_motel_room_shoulder_extra_persons',
    'Extra Large Motel Room, 1 night, April 17 - May 21 date range, +2 extra persons.',
    'Published Extra Large Motel Room rate for the April 17 - May 21 range: $180.00/night, plus $20.00/night per extra person x2.',
    22_000,
  ),
  gapCase(
    'heritage_inn_deluxe_multi_night',
    '3rd Floor Deluxe Room, 2 nights, entirely within the June 5-25 date range.',
    'Published 3rd Floor Deluxe rate for the June 5-25 range: $275.00/night x 2 nights (the per-night multiplication itself '
    + 'is not the blocker — only which rate applies for the date is).',
    55_000,
  ),
  {
    id: 'heritage_inn_isolated_mechanism',
    sourceRef: SOURCE,
    scenario:
      'Breezeway at its already-known June 5-25 rate ($245.00/night — no season lookup performed), 1 night, '
      + '+2 extra persons, weekend.',
    commercialRules:
      'Isolates the additive/multiplicative mechanism only: one hard-coded nightly rate ($245.00) x 1 night, plus '
      + '$20.00/night per extra person x2, plus the flat $20.00 weekend surcharge. Does not test or claim to solve the '
      + 'date/season rate-selection gap exercised by the other four cases in this merchant.',
    expectedTotalMinor: 24_500 + 2 * 2_000 + 2_000,
    expectedCurrency: 'USD',
    representable: true,
    contract: isolatedMechanismContract(),
    inputs: { nights: 1, extra_persons: 2, is_weekend: true },
  },
];
