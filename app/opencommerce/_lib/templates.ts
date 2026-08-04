/* ------------------------------------------------------------------ */
/*  Fixed vertical templates for the import pipeline.                  */
/*                                                                     */
/*  Extraction SELECTS one of these templates and POPULATES it from    */
/*  scraped content — it never generates schemas or UI from pages.     */
/*  Pure data + pure functions: safe to import from both the server    */
/*  extraction layer and the client onboarding flow.                   */
/* ------------------------------------------------------------------ */

import type { Offering, OfferingTypeSchema, PilotFlow } from './types';

export type VerticalTemplate = {
  key: string;
  label: string;
  /** hint shown to the classifier — what kind of site this template fits */
  description: string;
  offeringTypes: OfferingTypeSchema[];
};

const HOSPITALITY: VerticalTemplate = {
  key: 'hospitality',
  label: 'Hospitality',
  description:
    'Hotels, guesthouses, resorts, vacation rentals: properties, room categories, excursions/experiences, transfers, guest policies.',
  offeringTypes: [
    {
      key: 'properties',
      label: 'Properties',
      labelSingular: 'Property',
      description: 'Hotels and guesthouses this merchant operates.',
      fields: [
        { key: 'name', label: 'Name', type: 'text', required: true },
        { key: 'location', label: 'Location', type: 'text' },
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'tags', label: 'Tags', type: 'tags' },
      ],
      listColumns: ['name', 'location'],
    },
    {
      key: 'rooms',
      label: 'Rooms',
      labelSingular: 'Room',
      description: 'Room categories per property.',
      fields: [
        { key: 'name', label: 'Room name', type: 'text', required: true },
        { key: 'property', label: 'Property', type: 'select' },
        { key: 'sleeps', label: 'Sleeps', type: 'number', min: 1, max: 12 },
        { key: 'base_rate', label: 'Base rate / night', type: 'money', help: 'Estimate from public data — confirm before publishing.' },
        { key: 'description', label: 'Description', type: 'textarea' },
      ],
      listColumns: ['name', 'property', 'sleeps', 'base_rate'],
      relation: { fieldKey: 'property', targetType: 'properties' },
    },
    {
      key: 'experiences',
      label: 'Experiences',
      labelSingular: 'Experience',
      description: 'Excursions and activities.',
      fields: [
        { key: 'name', label: 'Experience', type: 'text', required: true },
        { key: 'duration', label: 'Duration', type: 'text' },
        { key: 'price', label: 'Price / person', type: 'money' },
        { key: 'description', label: 'Description', type: 'textarea' },
      ],
      listColumns: ['name', 'duration', 'price'],
    },
    {
      key: 'transfers',
      label: 'Transfers',
      labelSingular: 'Transfer',
      description: 'Airport and inter-island transfers.',
      fields: [
        { key: 'name', label: 'Transfer', type: 'text', required: true },
        { key: 'route', label: 'Route', type: 'text' },
        { key: 'vehicle', label: 'Vehicle', type: 'text' },
        { key: 'price', label: 'Price / person', type: 'money' },
      ],
      listColumns: ['name', 'route', 'price'],
    },
    {
      key: 'policies',
      label: 'Policies',
      labelSingular: 'Policy',
      description: 'Rules agents must respect before quoting or executing.',
      fields: [
        { key: 'name', label: 'Policy', type: 'text', required: true },
        { key: 'category', label: 'Category', type: 'select', options: ['booking', 'payment', 'cancellation', 'general'] },
        { key: 'summary', label: 'Summary', type: 'textarea', required: true },
      ],
      listColumns: ['name', 'category'],
    },
  ],
};

const GENERIC: VerticalTemplate = {
  key: 'generic',
  label: 'Generic services',
  description:
    'Any merchant that does not fit a more specific vertical: services or products with a unit and price, plus policies.',
  offeringTypes: [
    {
      key: 'services',
      label: 'Services',
      labelSingular: 'Service',
      description: 'What this merchant sells or executes.',
      fields: [
        { key: 'name', label: 'Name', type: 'text', required: true },
        { key: 'unit', label: 'Unit', type: 'text', help: 'e.g. per hour, per order, per night' },
        { key: 'price', label: 'Price', type: 'money' },
        { key: 'description', label: 'Description', type: 'textarea' },
      ],
      listColumns: ['name', 'unit', 'price'],
    },
    {
      key: 'policies',
      label: 'Policies',
      labelSingular: 'Policy',
      description: 'Rules agents must respect before quoting or executing.',
      fields: [
        { key: 'name', label: 'Policy', type: 'text', required: true },
        { key: 'category', label: 'Category', type: 'select', options: ['booking', 'payment', 'cancellation', 'general'] },
        { key: 'summary', label: 'Summary', type: 'textarea', required: true },
      ],
      listColumns: ['name', 'category'],
    },
  ],
};

export const VERTICAL_TEMPLATES: VerticalTemplate[] = [HOSPITALITY, GENERIC];

export function templateByKey(key: string): VerticalTemplate {
  return VERTICAL_TEMPLATES.find((t) => t.key === key) ?? GENERIC;
}

/* ── flow generation — pure data out, rendered by the generic runtime ── */

const HANDOFF = {
  label: 'Request booking',
  note: 'Demo handoff — no real booking or payment is executed.',
};

function hospitalityFlows(offerings: Offering[]): PilotFlow[] {
  const hasTransfers = offerings.some((o) => o.type === 'transfers');
  const hasExperiences = offerings.some((o) => o.type === 'experiences');
  return [
    {
      key: 'book_stay',
      label: 'Book a stay',
      description: 'Assemble a stay from rooms, transfers and experiences. Prices are estimates until the merchant confirms them.',
      samplePrompts: [
        'A three-night stay for two people',
        'Two nights for a couple with airport transfer',
      ],
      variables: [
        {
          key: 'nights', label: 'Nights', type: 'number', required: true, min: 1, max: 30,
          question: 'How many nights would you like to stay?',
          parse: { patterns: ['(\\d+|one|two|three|four|five|six|seven)[- ]?night'] },
        },
        {
          key: 'guests', label: 'Guests', type: 'number', min: 1, max: 12, default: 2,
          question: 'How many guests are travelling?',
          parse: { patterns: ['(\\d+|one|two|three|four|five|six)\\s*(?:guests?|people|persons?|pax)', 'for\\s+(a couple)'] },
        },
        {
          key: 'transfer', label: 'Airport transfer', type: 'boolean', default: false,
          question: 'Do you need an airport transfer?',
          parse: { keywords: ['transfer', 'airport', 'pick up', 'pickup'] },
        },
      ],
      slots: [
        {
          key: 'room', label: 'Room', offeringType: 'rooms', required: true,
          keywordBoost: true,
          filters: [{ field: 'sleeps', op: 'gte', valueFrom: 'guests' }],
          prefer: [{ field: 'base_rate', direction: 'asc' }],
          price: { field: 'base_rate', multiplyBy: ['nights'], unitNote: '/ night' },
          assumption: 'Nightly rates are estimates from public data until the merchant confirms them.',
        },
        ...(hasTransfers ? [{
          key: 'transfer', label: 'Transfer', offeringType: 'transfers',
          enabledBy: 'transfer', keywordBoost: true,
          prefer: [{ field: 'price', direction: 'asc' as const }],
          price: { field: 'price', multiplyBy: ['guests'], unitNote: '/ person' },
        }] : []),
        ...(hasExperiences ? [{
          key: 'experience', label: 'Experience', offeringType: 'experiences',
          keywordBoost: true,
          prefer: [{ field: 'price', direction: 'asc' as const }],
          price: { field: 'price', multiplyBy: ['guests'], unitNote: '/ person' },
        }] : []),
      ],
      policyCategories: ['booking', 'payment', 'cancellation'],
      handoff: HANDOFF,
    },
  ];
}

function genericFlows(): PilotFlow[] {
  return [
    {
      key: 'request_quote',
      label: 'Request a quote',
      description: 'Match buyer intent to a service and assemble an estimated quote. Prices are estimates until the merchant confirms them.',
      samplePrompts: ['I need a quote for two units', 'What would one order cost?'],
      variables: [
        {
          key: 'quantity', label: 'Quantity', type: 'number', min: 1, max: 100, default: 1,
          question: 'How many units do you need?',
          parse: { patterns: ['(\\d+|one|two|three|four|five)\\s*(?:units?|orders?|hours?|items?|x)'] },
        },
      ],
      slots: [
        {
          key: 'service', label: 'Service', offeringType: 'services', required: true,
          keywordBoost: true,
          prefer: [{ field: 'price', direction: 'asc' }],
          price: { field: 'price', multiplyBy: ['quantity'] },
          assumption: 'Prices are estimates from public data until the merchant confirms them.',
        },
      ],
      policyCategories: ['booking', 'payment'],
      handoff: { label: 'Request service', note: 'Demo handoff — no real order or payment is executed.' },
    },
  ];
}

/** Build pilot flows for a template from imported offerings — pure data. */
export function buildFlows(templateKey: string, offerings: Offering[]): PilotFlow[] {
  if (templateKey === 'hospitality') return hospitalityFlows(offerings);
  return genericFlows();
}
