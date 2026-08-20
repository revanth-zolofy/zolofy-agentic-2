/**
 * Merchant 2 (multi-component service quote): Charlie O's Photography, a
 * real portrait studio. Every price below is from the studio's own public
 * pricing page — not customer or transaction data. No affiliation implied.
 *
 * Source: https://www.charlieosphotography.com/pricing/senior-portrait-pricing/
 * Captured: 2026-08-16.
 *
 * Four of five cases compose several simple simultaneous rules (an
 * always-on session fee, an optional package selected by exact key, a
 * quantity-priced a-la-carte print, and boolean-gated flat add-ons) — all
 * representable with existing vocabulary. The fifth is a genuine gap: the
 * studio's wallet-print pricing switches from a per-unit rate to a
 * fixed-quantity bulk bundle price past a threshold, which PricingRule
 * cannot express (see gap detail).
 */

import { money } from '../../../src/money/index.ts';
import { SCHEMA_ID } from '../../../src/schema-id.ts';
import type { UnhashedContract } from '../../../src/contract/types.ts';
import type { BenchmarkCase, SourceRef } from '../harness.ts';

const SOURCE: SourceRef = {
  merchant: "Charlie O's Photography",
  url: 'https://www.charlieosphotography.com/pricing/senior-portrait-pricing/',
  capturedAt: '2026-08-16',
  note: 'Public pricing page; no customer/transaction data.',
};

const SESSION_FEE_MINOR = 4_000;

const PACKAGES = {
  printed_a: 20_000,
  printed_b: 30_000,
  printed_graduate: 40_000,
  printed_deluxe_graduate: 50_000,
  digital_a: 10_000,
  digital_b: 18_000,
  digital_c: 25_000,
  digital_d: 35_000,
} as const;

const PRINT_8X10_MINOR = 3_000;
const PRINT_5X7_MINOR = 2_000;
const SPIRAL_BOOK_MINOR = 7_500;
const ANNOUNCEMENTS_25_MINOR = 6_000;

function contract(): UnhashedContract {
  return {
    schema_version: SCHEMA_ID,
    contract_id: 'ctr_fidelity_charlie_os_photography',
    merchant_id: 'mrc_fidelity_charlie_os_photography',
    version: 1,
    status: 'draft',
    offerings: {
      types: [
        {
          key: 'session',
          label: 'Session',
          label_singular: 'Session',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'fee', label: 'Fee', type: 'money' }],
          list_columns: ['name', 'fee'],
        },
        {
          key: 'packages',
          label: 'Packages',
          label_singular: 'Package',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'package_key', label: 'Package key', type: 'select', options: Object.keys(PACKAGES), required: true },
            { key: 'price', label: 'Price', type: 'money' },
          ],
          list_columns: ['name', 'package_key', 'price'],
        },
        // Each distinct a-la-carte print size and each distinct add-on gets
        // its OWN offering type with exactly one item. `filter_offerings`
        // rules accumulate across every PricingRule that shares an
        // `offering_type` — two literal-value filters on one shared type
        // would intersect to zero candidates for both rules. One type per
        // item, with no filter needed at all (sole_match is automatic for a
        // single item), avoids that collision entirely.
        {
          key: 'print_8x10',
          label: '8x10 Prints',
          label_singular: '8x10 Print',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'unit_price', label: 'Unit price', type: 'money' }],
          list_columns: ['name', 'unit_price'],
        },
        {
          key: 'print_5x7',
          label: '5x7 Prints',
          label_singular: '5x7 Print',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'unit_price', label: 'Unit price', type: 'money' }],
          list_columns: ['name', 'unit_price'],
        },
        {
          key: 'addon_spiral_book',
          label: 'Spiral Proof Book',
          label_singular: 'Spiral Proof Book',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'price', label: 'Price', type: 'money' }],
          list_columns: ['name', 'price'],
        },
        {
          key: 'addon_announcements',
          label: 'Announcements',
          label_singular: 'Announcements (25)',
          fields: [{ key: 'name', label: 'Name', type: 'text', required: true }, { key: 'price', label: 'Price', type: 'money' }],
          list_columns: ['name', 'price'],
        },
      ],
      items: [
        { id: 'off_session', type: 'session', active: true, values: { name: 'Studio or outdoor session', fee: money('USD', SESSION_FEE_MINOR) } },
        ...Object.entries(PACKAGES).map(([key, priceMinor]) => ({
          id: `off_pkg_${key}`,
          type: 'packages',
          active: true,
          values: { name: key, package_key: key, price: money('USD', priceMinor) },
        })),
        { id: 'off_print_8x10', type: 'print_8x10', active: true, values: { name: '8x10 print', unit_price: money('USD', PRINT_8X10_MINOR) } },
        { id: 'off_print_5x7', type: 'print_5x7', active: true, values: { name: '5x7 print', unit_price: money('USD', PRINT_5X7_MINOR) } },
        { id: 'off_addon_spiral', type: 'addon_spiral_book', active: true, values: { name: 'Spiral proof book', price: money('USD', SPIRAL_BOOK_MINOR) } },
        { id: 'off_addon_announcements', type: 'addon_announcements', active: true, values: { name: 'Announcements (25)', price: money('USD', ANNOUNCEMENTS_25_MINOR) } },
      ],
    },
    inputs: [
      { key: 'include_package', label: 'Include a package', type: 'boolean', default: false },
      { key: 'package_key', label: 'Package', type: 'select', options: Object.keys(PACKAGES) },
      { key: 'count_8x10', label: '8x10 prints', type: 'integer', min: 0, max: 100, default: 0 },
      { key: 'count_5x7', label: '5x7 prints', type: 'integer', min: 0, max: 100, default: 0 },
      { key: 'add_spiral_book', label: 'Add spiral proof book', type: 'boolean', default: false },
      { key: 'add_announcements', label: 'Add announcements (25)', type: 'boolean', default: false },
    ],
    pricing: [
      { id: 'prc_session_fee', offering_type: 'session', base_field: 'fee' },
      { id: 'prc_package', offering_type: 'packages', base_field: 'price' },
      { id: 'prc_print_8x10', offering_type: 'print_8x10', base_field: 'unit_price', quantity_inputs: ['count_8x10'] },
      { id: 'prc_print_5x7', offering_type: 'print_5x7', base_field: 'unit_price', quantity_inputs: ['count_5x7'] },
      { id: 'prc_addon_spiral', offering_type: 'addon_spiral_book', base_field: 'price' },
      { id: 'prc_addon_announcements', offering_type: 'addon_announcements', base_field: 'price' },
    ],
    rules: [
      { id: 'rul_package_enabled', type: 'enable_when', offering_type: 'packages', input: 'include_package' },
      { id: 'rul_package_key', type: 'filter_offerings', offering_type: 'packages', field: 'package_key', op: 'eq', input: 'package_key' },
      { id: 'rul_addon_spiral_enabled', type: 'enable_when', offering_type: 'addon_spiral_book', input: 'add_spiral_book' },
      { id: 'rul_addon_announcements_enabled', type: 'enable_when', offering_type: 'addon_announcements', input: 'add_announcements' },
    ],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    quote_ttl: { seconds: 900 },
    metadata: { source: 'charlieosphotography.com' },
    trust: [],
    created_at: '2026-08-16T00:00:00.000Z',
  };
}

export const charlieOsPhotographyCases: readonly BenchmarkCase[] = [
  {
    id: 'photography_printed_package_a',
    sourceRef: SOURCE,
    scenario: 'Session fee plus Printed Package A, no add-ons.',
    commercialRules: 'Flat $40.00 session fee plus the flat $200.00 Printed Package A.',
    expectedTotalMinor: SESSION_FEE_MINOR + PACKAGES.printed_a,
    expectedCurrency: 'USD',
    representable: true,
    contract: contract(),
    inputs: { include_package: true, package_key: 'printed_a' },
  },
  {
    id: 'photography_digital_b_plus_spiral',
    sourceRef: SOURCE,
    scenario: 'Session fee plus Digital Package B plus a spiral proof book.',
    commercialRules: 'Flat $40.00 session fee, flat $180.00 Digital Package B, flat $75.00 spiral proof book add-on.',
    expectedTotalMinor: SESSION_FEE_MINOR + PACKAGES.digital_b + SPIRAL_BOOK_MINOR,
    expectedCurrency: 'USD',
    representable: true,
    contract: contract(),
    inputs: { include_package: true, package_key: 'digital_b', add_spiral_book: true },
  },
  {
    id: 'photography_a_la_carte_only',
    sourceRef: SOURCE,
    scenario: 'Session fee plus 3 a la carte 8x10 prints and 2 a la carte 5x7 prints, no package.',
    commercialRules: 'Flat $40.00 session fee, 8x10 prints at $30.00/each x3, 5x7 prints at $20.00/each x2, no package selected.',
    expectedTotalMinor: SESSION_FEE_MINOR + 3 * PRINT_8X10_MINOR + 2 * PRINT_5X7_MINOR,
    expectedCurrency: 'USD',
    representable: true,
    contract: contract(),
    inputs: { count_8x10: 3, count_5x7: 2 },
  },
  {
    id: 'photography_deluxe_graduate_plus_announcements',
    sourceRef: SOURCE,
    scenario: 'Session fee plus the Deluxe Graduate package plus announcements.',
    commercialRules: 'Flat $40.00 session fee, flat $500.00 Deluxe Graduate package, flat $60.00 announcements (25) add-on.',
    expectedTotalMinor: SESSION_FEE_MINOR + PACKAGES.printed_deluxe_graduate + ANNOUNCEMENTS_25_MINOR,
    expectedCurrency: 'USD',
    representable: true,
    contract: contract(),
    inputs: { include_package: true, package_key: 'printed_deluxe_graduate', add_announcements: true },
  },
  {
    id: 'photography_wallet_bulk_special',
    sourceRef: SOURCE,
    scenario: 'Session fee plus 40 wallet prints from one pose, using the published bulk special.',
    commercialRules:
      'Wallets are priced two ways depending on quantity: $25.00 per pose under the standard rule, OR a fixed bundle of '
      + '"40 additional wallets for $40.00" under the published bulk special. A real buyer ordering 40 wallets pays the '
      + '$40.00 bundle price, not 40 x the per-pose rate.',
    expectedTotalMinor: SESSION_FEE_MINOR + 4_000,
    expectedCurrency: 'USD',
    representable: false,
    gap: {
      missingPrimitive: 'tiered_bulk_unit_pricing',
      detail:
        'PricingRule supports exactly one linear formula per rule: base_field x quantity_inputs x factor(s). There is no '
        + 'way to price the first N units one way and additional units past a quantity threshold at a different '
        + '(bundle/bulk) rate for the same offering — no per-item pricing "mode switch" keyed on ordered quantity exists '
        + 'in the vocabulary.',
    },
  },
];
