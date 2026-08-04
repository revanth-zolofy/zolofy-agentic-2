/* ------------------------------------------------------------------ */
/*  Curated public-data import source: Kaani Hotels (Maafushi).       */
/*                                                                    */
/*  This is the ONLY place Kaani-specific data may live. It is       */
/*  consumed by the generic importer when a matching website URL is   */
/*  entered during onboarding — the same flow every merchant uses.    */
/*                                                                    */
/*  Data is curated from public information for demo purposes.        */
/*  Pricing and availability are estimates flagged as requiring       */
/*  merchant confirmation. No affiliation or partnership implied.     */
/* ------------------------------------------------------------------ */

import type { ImportSource, Offering, OfferingTypeSchema, PilotFlow } from '../_lib/types';

const offeringTypes: OfferingTypeSchema[] = [
  {
    key: 'properties',
    label: 'Properties',
    labelSingular: 'Property',
    description: 'Hotels and guesthouses operated by the group.',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true },
      { key: 'location', label: 'Location', type: 'text', required: true },
      { key: 'star_rating', label: 'Star rating', type: 'number', min: 1, max: 5 },
      { key: 'description', label: 'Description', type: 'textarea' },
      { key: 'tags', label: 'Tags', type: 'tags' },
    ],
    listColumns: ['name', 'location', 'star_rating'],
  },
  {
    key: 'rooms',
    label: 'Rooms',
    labelSingular: 'Room',
    description: 'Room categories per property.',
    fields: [
      { key: 'name', label: 'Room name', type: 'text', required: true },
      { key: 'property', label: 'Property', type: 'select', required: true },
      { key: 'sleeps', label: 'Sleeps', type: 'number', min: 1, max: 6 },
      { key: 'base_rate', label: 'Base rate / night', type: 'money', help: 'Nightly base rate before meal plans and season.' },
      { key: 'sea_view', label: 'Sea view', type: 'boolean' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    listColumns: ['name', 'property', 'sleeps', 'base_rate'],
    relation: { fieldKey: 'property', targetType: 'properties' },
  },
  {
    key: 'packages',
    label: 'Packages',
    labelSingular: 'Package',
    description: 'Multi-night bundles with inclusions.',
    fields: [
      { key: 'name', label: 'Package name', type: 'text', required: true },
      { key: 'nights', label: 'Nights', type: 'number', min: 1, max: 14 },
      { key: 'includes', label: 'Includes', type: 'tags' },
      { key: 'price', label: 'Package price', type: 'money' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    listColumns: ['name', 'nights', 'price'],
  },
  {
    key: 'transfers',
    label: 'Transfers',
    labelSingular: 'Transfer',
    description: 'Airport and inter-island transfers.',
    fields: [
      { key: 'name', label: 'Transfer', type: 'text', required: true },
      { key: 'route', label: 'Route', type: 'text' },
      { key: 'vehicle', label: 'Vehicle', type: 'select', options: ['Speedboat', 'Public ferry', 'Seaplane'] },
      { key: 'capacity', label: 'Capacity', type: 'number', min: 1, max: 40 },
      { key: 'price', label: 'Price / person', type: 'money' },
    ],
    listColumns: ['name', 'vehicle', 'price'],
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
    key: 'addons',
    label: 'Add-ons',
    labelSingular: 'Add-on',
    description: 'Bookable extras.',
    fields: [
      { key: 'name', label: 'Add-on', type: 'text', required: true },
      { key: 'unit', label: 'Unit', type: 'text', help: 'e.g. per stay, per person, per day' },
      { key: 'price', label: 'Price', type: 'money' },
    ],
    listColumns: ['name', 'unit', 'price'],
  },
  {
    key: 'dining_spa',
    label: 'Dining & Spa',
    labelSingular: 'Venue',
    description: 'Restaurants, cafés, and spa venues.',
    fields: [
      { key: 'name', label: 'Venue', type: 'text', required: true },
      { key: 'venue_type', label: 'Type', type: 'select', options: ['Dining', 'Spa'], required: true },
      { key: 'price_range', label: 'Price range', type: 'text' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    listColumns: ['name', 'venue_type', 'price_range'],
  },
  {
    key: 'policies',
    label: 'Policies',
    labelSingular: 'Policy',
    description: 'Rules agents must respect before quoting or booking.',
    fields: [
      { key: 'name', label: 'Policy', type: 'text', required: true },
      { key: 'category', label: 'Category', type: 'select', options: ['Cancellation', 'Check-in', 'Children', 'Payment', 'Conduct'], required: true },
      { key: 'summary', label: 'Summary', type: 'textarea', required: true },
    ],
    listColumns: ['name', 'category'],
  },
];

const offerings: Offering[] = [
  /* properties */
  {
    id: 'off_prop_grand', type: 'properties', status: 'active',
    values: {
      name: 'Kaani Grand Seaview', location: 'Maafushi, Maldives', star_rating: 4,
      description: 'Beachfront hotel on Maafushi with sea-facing rooms and rooftop dining.',
      tags: ['beachfront', 'family', 'rooftop'],
    },
  },
  {
    id: 'off_prop_village', type: 'properties', status: 'active',
    values: {
      name: 'Kaani Village & Spa', location: 'Maafushi, Maldives', star_rating: 4,
      description: 'Garden-side hotel with spa, pool, and family rooms a short walk from Bikini Beach.',
      tags: ['spa', 'pool', 'garden'],
    },
  },
  /* rooms */
  {
    id: 'off_room_deluxe_sea', type: 'rooms', status: 'active',
    needsConfirmation: ['base_rate'],
    values: {
      name: 'Deluxe Sea View', property: 'off_prop_grand', sleeps: 2, base_rate: 145,
      sea_view: true, description: 'King room with balcony facing the lagoon.',
    },
  },
  {
    id: 'off_room_family', type: 'rooms', status: 'active',
    needsConfirmation: ['base_rate'],
    values: {
      name: 'Family Suite', property: 'off_prop_grand', sleeps: 4, base_rate: 210,
      sea_view: false, description: 'Two connecting rooms for families.',
    },
  },
  {
    id: 'off_room_spa_deluxe', type: 'rooms', status: 'active',
    needsConfirmation: ['base_rate'],
    values: {
      name: 'Deluxe Garden', property: 'off_prop_village', sleeps: 2, base_rate: 120,
      sea_view: false, description: 'Quiet garden-side deluxe room near the spa.',
    },
  },
  /* packages */
  {
    id: 'off_pkg_honeymoon', type: 'packages', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Honeymoon Escape', nights: 4,
      includes: ['sea view room', 'half board', 'sunset cruise', 'couple spa session'],
      price: 780, description: '4 nights for two with romantic extras.',
    },
  },
  {
    id: 'off_pkg_dive', type: 'packages', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Dive & Stay', nights: 5,
      includes: ['room', 'breakfast', '6 guided dives', 'equipment'],
      price: 940, description: '5 nights with a 6-dive package at nearby reefs.',
    },
  },
  /* transfers */
  {
    id: 'off_tr_speedboat', type: 'transfers', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Malé Airport Speedboat', route: 'Velana Intl → Maafushi', vehicle: 'Speedboat',
      capacity: 20, price: 30,
    },
  },
  {
    id: 'off_tr_ferry', type: 'transfers', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Public Ferry', route: 'Malé → Maafushi', vehicle: 'Public ferry',
      capacity: 40, price: 3,
    },
  },
  /* experiences */
  {
    id: 'off_exp_sandbank', type: 'experiences', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Sandbank Picnic', duration: 'Half day', price: 55,
      description: 'Private sandbank visit with picnic lunch and snorkeling.',
    },
  },
  {
    id: 'off_exp_whaleshark', type: 'experiences', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Whale Shark Trip', duration: 'Full day', price: 85,
      description: 'South Ari atoll whale shark snorkeling excursion.',
    },
  },
  {
    id: 'off_exp_night_fishing', type: 'experiences', status: 'active',
    needsConfirmation: ['price'],
    values: {
      name: 'Night Fishing', duration: '3 hours', price: 35,
      description: 'Traditional Maldivian hand-line fishing at sunset.',
    },
  },
  /* add-ons */
  {
    id: 'off_add_halfboard', type: 'addons', status: 'active',
    needsConfirmation: ['price'],
    values: { name: 'Half Board Upgrade', unit: 'per person / day', price: 25 },
  },
  {
    id: 'off_add_early', type: 'addons', status: 'active',
    needsConfirmation: ['price'],
    values: { name: 'Early Check-in', unit: 'per stay', price: 40 },
  },
  {
    id: 'off_add_spa_session', type: 'addons', status: 'active',
    needsConfirmation: ['price'],
    values: { name: 'Couple Spa Session', unit: 'per session', price: 90 },
  },
  {
    id: 'off_add_private_dining', type: 'addons', status: 'active',
    needsConfirmation: ['price'],
    values: { name: 'Private Beach Dining', unit: 'per dinner', price: 120 },
  },
  /* dining & spa */
  {
    id: 'off_ds_rooftop', type: 'dining_spa', status: 'active',
    needsConfirmation: ['price_range'],
    values: {
      name: 'Rooftop Restaurant', venue_type: 'Dining', price_range: '$$',
      description: 'Sunset dining over the lagoon at Kaani Grand Seaview.',
    },
  },
  {
    id: 'off_ds_spa', type: 'dining_spa', status: 'active',
    needsConfirmation: ['price_range'],
    values: {
      name: 'Kaani Spa', venue_type: 'Spa', price_range: '$$',
      description: 'Treatments and massages at Kaani Village & Spa.',
    },
  },
  /* policies */
  {
    id: 'off_pol_cancel', type: 'policies', status: 'active',
    values: {
      name: 'Free cancellation window', category: 'Cancellation',
      summary: 'Free cancellation until 7 days before arrival; one night charged after.',
    },
  },
  {
    id: 'off_pol_checkin', type: 'policies', status: 'active',
    values: {
      name: 'Check-in / check-out', category: 'Check-in',
      summary: 'Check-in from 14:00, check-out by 12:00. Early/late subject to availability.',
    },
  },
  {
    id: 'off_pol_children', type: 'policies', status: 'active',
    values: {
      name: 'Children policy', category: 'Children',
      summary: 'Children under 6 stay free sharing existing bedding; family rooms recommended for 2+.',
    },
  },
];

/* ── configured agent flows (pure data — rendered by the generic runtime) ── */

const flows: PilotFlow[] = [
  {
    key: 'stay',
    label: 'Personalized Maldives stay',
    description: 'Tell the agent what kind of stay you want. It resolves rooms, transfers, experiences, and extras against merchant rules.',
    samplePrompts: [
      'Plan a four-night honeymoon for two under $1,500 with transfers, an excursion, spa and private dining.',
      'Family week for 4 people with transfers and a whale shark trip',
      '3 nights for two on a budget with snorkeling',
    ],
    variables: [
      {
        key: 'nights', label: 'Nights', type: 'number', required: true, min: 1, max: 14,
        question: 'How many nights will you stay?',
        parse: { patterns: ['(\\w+)[- ]?night'] },
      },
      {
        key: 'guests', label: 'Guests', type: 'number', required: true, min: 1, max: 6,
        question: 'How many guests are travelling?',
        parse: { patterns: ['\\bfor (\\w+)\\b', '(\\d+)\\s*(?:people|guests|pax|adults)'] },
      },
      {
        key: 'budget', label: 'Budget cap (USD)', type: 'number', min: 100, max: 20000,
        question: 'Do you have a budget cap in USD? (optional)',
        parse: { patterns: ['under\\s*\\$?([\\d,]+)', 'budget\\s*(?:of\\s*)?\\$?([\\d,]+)', '\\$([\\d,]+)'] },
      },
      {
        key: 'occasion', label: 'Occasion', type: 'select',
        options: ['Honeymoon', 'Family', 'Diving', 'Leisure'], default: 'Leisure',
        question: 'What is the occasion?',
        parse: { keywordMap: { honeymoon: 'Honeymoon', anniversary: 'Honeymoon', family: 'Family', kids: 'Family', diving: 'Diving', dive: 'Diving' } },
      },
      {
        key: 'include_transfers', label: 'Airport transfers', type: 'boolean', default: false,
        question: 'Include airport transfers?',
        parse: { keywords: ['transfer', 'airport'] },
      },
      {
        key: 'include_excursion', label: 'Excursion', type: 'boolean', default: false,
        question: 'Include an excursion?',
        parse: { keywords: ['excursion', 'snorkel', 'whale', 'sandbank', 'picnic', 'fishing', 'trip'] },
      },
      {
        key: 'include_spa', label: 'Spa', type: 'boolean', default: false,
        question: 'Include a spa session?',
        parse: { keywords: ['spa', 'massage'] },
      },
      {
        key: 'include_dining', label: 'Private dining', type: 'boolean', default: false,
        question: 'Include private dining?',
        parse: { keywords: ['dining', 'dinner'] },
      },
    ],
    slots: [
      {
        key: 'room', label: 'Room', offeringType: 'rooms', required: true,
        filters: [{ field: 'sleeps', op: 'gte', valueFrom: 'guests' }],
        keywordBoost: true,
        prefer: [{ field: 'sea_view', direction: 'desc' }, { field: 'base_rate', direction: 'asc' }],
        price: { field: 'base_rate', multiplyBy: ['nights'], unitNote: 'per night' },
        assumption: 'Room is held as a booking request only — no live availability was checked.',
      },
      {
        key: 'transfers', label: 'Airport transfers', offeringType: 'transfers', enabledBy: 'include_transfers',
        filters: [{ field: 'capacity', op: 'gte', valueFrom: 'guests' }],
        prefer: [{ field: 'price', direction: 'desc' }],
        price: { field: 'price', multiplyBy: ['guests'], factor: 2, unitNote: 'per person, round trip' },
        assumption: 'Round-trip airport transfers assumed.',
      },
      {
        key: 'excursion', label: 'Excursion', offeringType: 'experiences', enabledBy: 'include_excursion',
        keywordBoost: true,
        prefer: [{ field: 'price', direction: 'desc' }],
        price: { field: 'price', multiplyBy: ['guests'], unitNote: 'per person' },
      },
      {
        key: 'spa', label: 'Spa', offeringType: 'addons', enabledBy: 'include_spa',
        filters: [{ field: 'name', op: 'includes', value: 'Spa' }],
        price: { field: 'price', unitNote: 'per session' },
      },
      {
        key: 'dining', label: 'Private dining', offeringType: 'addons', enabledBy: 'include_dining',
        filters: [{ field: 'name', op: 'includes', value: 'Dining' }],
        price: { field: 'price', unitNote: 'per dinner' },
      },
    ],
    budgetVariable: 'budget',
    policyCategories: ['Cancellation', 'Check-in', 'Children'],
    handoff: {
      label: 'Booking request to merchant',
      note: 'Sends a simulated booking request for merchant confirmation. No payment is taken, no inventory is held, and no real booking is made — unofficial demo.',
    },
  },
  {
    key: 'transfer',
    label: 'Airport transfer resolver',
    description: 'Resolve an airport transfer against capacity and vehicle rules.',
    samplePrompts: [
      'Airport transfer for 3 people by speedboat',
      'Round trip transfers for two',
    ],
    variables: [
      {
        key: 'guests', label: 'Passengers', type: 'number', required: true, min: 1, max: 20,
        question: 'How many passengers?',
        parse: { patterns: ['\\bfor (\\w+)\\b', '(\\d+)\\s*(?:people|pax|passengers|guests)'] },
      },
      {
        key: 'vehicle', label: 'Vehicle preference', type: 'select',
        options: ['Speedboat', 'Public ferry'],
        question: 'Any vehicle preference? (optional)',
        parse: { keywordMap: { speedboat: 'Speedboat', ferry: 'Public ferry' } },
      },
      {
        key: 'round_trip', label: 'Round trip', type: 'boolean', default: false,
        question: 'Is this a round trip?',
        parse: { keywords: ['round', 'return', 'both ways'] },
      },
    ],
    slots: [
      {
        key: 'transfer', label: 'Transfer', offeringType: 'transfers', required: true,
        filters: [{ field: 'capacity', op: 'gte', valueFrom: 'guests' }],
        filterByVariable: { field: 'vehicle', variable: 'vehicle' },
        prefer: [{ field: 'price', direction: 'desc' }],
        price: { field: 'price', multiplyBy: ['guests'], factorWhen: { variable: 'round_trip', factor: 2 }, unitNote: 'per person' },
        assumption: 'Pickup time is coordinated by the merchant after confirmation.',
      },
    ],
    policyCategories: ['Check-in'],
    handoff: {
      label: 'Transfer request to merchant',
      note: 'Sends a simulated transfer request for merchant confirmation. No payment or dispatch — unofficial demo.',
    },
  },
];

export const kaaniHotelsSource: ImportSource = {
  domains: ['kaanihotels.com', 'www.kaanihotels.com', 'kaani.com.mv'],
  suggestedSlug: 'kaanihotels',
  name: 'Kaani Hotels',
  location: 'Maafushi, Maldives',
  currency: 'USD',
  tagline: 'Guesthouse-to-resort hospitality on Maafushi island.',
  disclaimer:
    'Demo configuration curated from public information. Not affiliated with or endorsed by Kaani Hotels. Pricing and availability are estimates and require merchant confirmation. No real bookings or payments.',
  offeringTypes,
  offerings,
  theme: { accent: '#0E7490' },
  flows,
};
