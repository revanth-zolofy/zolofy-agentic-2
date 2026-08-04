/**
 * Synthetic fixtures.
 *
 * Every business name, rate and policy below is invented for testing. No
 * identifiable merchant pricing or rate-card data from the application is
 * reproduced here — only the *shape* that the product proved useful.
 */

import { withContractHash } from '../../src/hash/contract-hash.ts';
import { SCHEMA_ID } from '../../src/schema-id.ts';
import type { CommerceContractV0, UnhashedContract } from '../../src/contract/types.ts';

export function syntheticLodgingContract(): UnhashedContract {
  return {
    schema_version: SCHEMA_ID,
    contract_id: 'ctr_lodging_synthetic',
    merchant_id: 'mrc_synthetic_lodging',
    version: 1,
    status: 'draft',
    offerings: {
      types: [
        {
          key: 'properties',
          label: 'Properties',
          label_singular: 'Property',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'locality', label: 'Locality', type: 'text' },
          ],
          list_columns: ['name', 'locality'],
        },
        {
          key: 'rooms',
          label: 'Rooms',
          label_singular: 'Room',
          fields: [
            { key: 'name', label: 'Room name', type: 'text', required: true },
            { key: 'property', label: 'Property', type: 'text' },
            { key: 'sleeps', label: 'Sleeps', type: 'number' },
            { key: 'base_rate', label: 'Base rate per night', type: 'money' },
            { key: 'sea_view', label: 'Sea view', type: 'boolean' },
          ],
          list_columns: ['name', 'sleeps', 'base_rate'],
          relation: { field_key: 'property', target_type: 'properties' },
        },
      ],
      items: [
        {
          id: 'off_prop_1',
          type: 'properties',
          active: true,
          values: { name: 'Northwind Guesthouse', locality: 'Testville' },
        },
        {
          id: 'off_room_1',
          type: 'rooms',
          active: true,
          values: {
            name: 'Garden Double',
            property: 'off_prop_1',
            sleeps: 2,
            base_rate: { currency: 'USD', amount_minor: 7_000 },
            sea_view: false,
          },
        },
        {
          id: 'off_room_2',
          type: 'rooms',
          active: true,
          values: {
            name: 'Upper Terrace',
            property: 'off_prop_1',
            sleeps: 4,
            base_rate: { currency: 'USD', amount_minor: 12_500 },
            sea_view: true,
          },
        },
      ],
    },
    inputs: [
      { key: 'nights', label: 'Nights', type: 'integer', required: true, min: 1, max: 30 },
      { key: 'guests', label: 'Guests', type: 'integer', min: 1, max: 8, default: 2 },
      { key: 'add_breakfast', label: 'Breakfast', type: 'boolean', default: false },
    ],
    pricing: [
      {
        id: 'prc_room_nightly',
        offering_type: 'rooms',
        base_field: 'base_rate',
        quantity_inputs: ['nights'],
        conditional_factors: [{ input: 'add_breakfast', factor: { n: 11, d: 10 } }],
        selection: 'lowest_amount',
        unit_note: 'per night',
      },
    ],
    rules: [
      {
        id: 'rul_capacity',
        type: 'filter_offerings',
        offering_type: 'rooms',
        field: 'sleeps',
        op: 'gte',
        input: 'guests',
      },
    ],
    policies: [
      {
        id: 'pol_cancellation',
        category: 'cancellation',
        title: 'Free cancellation',
        body: 'Cancel at no charge up to 48 hours before arrival.',
      },
    ],
    tax_treatment: { mode: 'tax_exclusive', rate_bps: 500 },
    quote_ttl: { seconds: 900 },
    metadata: { locale: 'en-GB' },
    trust: [],
    created_at: '2026-01-15T09:30:00.000Z',
  };
}

export function syntheticServicesContract(): UnhashedContract {
  return {
    schema_version: SCHEMA_ID,
    contract_id: 'ctr_services_synthetic',
    merchant_id: 'mrc_synthetic_services',
    version: 1,
    status: 'draft',
    offerings: {
      types: [
        {
          key: 'services',
          label: 'Services',
          label_singular: 'Service',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'unit', label: 'Unit', type: 'select', options: ['per_hour', 'per_job'] },
            { key: 'rate', label: 'Rate', type: 'money' },
          ],
          list_columns: ['name', 'unit', 'rate'],
        },
      ],
      items: [
        {
          id: 'off_svc_1',
          type: 'services',
          active: true,
          values: {
            name: 'Standard inspection',
            unit: 'per_job',
            rate: { currency: 'EUR', amount_minor: 4_500 },
          },
        },
      ],
    },
    inputs: [{ key: 'quantity', label: 'Quantity', type: 'integer', min: 1, max: 50, default: 1 }],
    pricing: [
      {
        id: 'prc_service',
        offering_type: 'services',
        base_field: 'rate',
        quantity_inputs: ['quantity'],
      },
    ],
    rules: [],
    policies: [],
    tax_treatment: { mode: 'not_specified' },
    quote_ttl: { seconds: 600 },
    metadata: {},
    trust: [],
    created_at: '2026-01-15T09:30:00.000Z',
  };
}

/** Fixture with a valid, freshly computed contract_hash. */
export async function hashedLodgingContract(): Promise<CommerceContractV0> {
  return (await withContractHash(syntheticLodgingContract())) as CommerceContractV0;
}

export async function hashedServicesContract(): Promise<CommerceContractV0> {
  return (await withContractHash(syntheticServicesContract())) as CommerceContractV0;
}
