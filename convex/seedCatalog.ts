import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { assertTrustedServer } from './_trustedServer';

/* Seeding WRITES the authoritative catalog, so it is an administrator
 * operation like any other write here -- not a convenience endpoint. */
export const seedInitialCatalog = mutation({
  args: { adminKey: v.string() },
  handler: async (ctx, args) => {
    assertTrustedServer(args.adminKey);
    const existing = await ctx.db.query('merchantProducts').first();
    if (existing) return { seeded: false, reason: 'catalog already has products' };

    const products = [
      {
        storeName: 'Grand Hyatt',
        storeLocation: 'Dubai, UAE',
        productName: 'Luxury Suite',
        productCategory: 'Hotels',
        unit: 'per night',
        baseRate: 450,
        currency: 'USD',
        formula: 'baseRate * nights * rooms + breakfast_rate * guests * nights',
        variables: [
          { name: 'nights',  label: 'Nights',        role: 'time',     min: 1,  max: 30, hint: 'How many nights?' },
          { name: 'rooms',   label: 'Rooms',          role: 'quantity', min: 1,  max: 5,  hint: 'How many rooms?' },
          { name: 'guests',  label: 'Guests',         role: 'quantity', min: 1,  max: 10, hint: 'How many guests?' },
        ],
        constants: { breakfast_rate: 45 },
        imageUrl: '',
        developerNote: '',
      },
      {
        storeName: 'Nikki Beach',
        storeLocation: 'Dubai, UAE',
        productName: 'Beach Club Day Pass',
        productCategory: 'Beach Resort',
        unit: 'per day',
        baseRate: 150,
        currency: 'USD',
        formula: 'baseRate * guests + cabana_rate * cabanas',
        variables: [
          { name: 'guests',  label: 'Guests',          role: 'quantity', min: 1, max: 20, hint: 'How many guests?' },
          { name: 'cabanas', label: 'Private cabanas', role: 'quantity', min: 0, max: 5,  hint: 'How many private cabanas? (0 for none)' },
        ],
        constants: { cabana_rate: 200 },
        imageUrl: '',
        developerNote: '',
      },
      {
        storeName: 'MSC Cruises',
        storeLocation: 'Barcelona, Spain',
        productName: 'Mediterranean Cruise Package',
        productCategory: 'Cruise',
        unit: 'per package',
        baseRate: 899,
        currency: 'USD',
        formula: 'baseRate * guests * nights + suite_upgrade * has_suite',
        variables: [
          { name: 'guests',    label: 'Guests',        role: 'quantity', min: 1, max: 6,  hint: 'How many guests?' },
          { name: 'nights',    label: 'Nights',        role: 'time',     min: 3, max: 14, hint: 'How many nights?' },
          { name: 'has_suite', label: 'Suite upgrade', role: 'quantity', min: 0, max: 1,  hint: 'Suite upgrade? 1=Yes 0=No' },
        ],
        constants: { suite_upgrade: 800 },
        imageUrl: '',
        developerNote: '',
      },
      {
        storeName: 'EventForge',
        storeLocation: 'Bangalore, India',
        productName: 'Corporate Event Package',
        productCategory: 'Events',
        unit: 'per event',
        baseRate: 45,
        currency: 'USD',
        formula: 'baseRate * attendees * duration_hours + av_package + catering_per_head * attendees',
        variables: [
          { name: 'attendees',       label: 'Attendees',     role: 'quantity', min: 10, max: 500, hint: 'How many attendees?' },
          { name: 'duration_hours',  label: 'Duration (hrs)',role: 'time',     min: 2,  max: 12,  hint: 'How many hours?' },
        ],
        constants: { av_package: 800, catering_per_head: 35 },
        imageUrl: '',
        developerNote: '',
      },
      {
        storeName: 'Zolofy Business',
        storeLocation: 'Global',
        productName: 'Business Travel Package',
        productCategory: 'Business',
        unit: 'per trip',
        baseRate: 1200,
        currency: 'USD',
        formula: 'baseRate * travelers + hotel_nights * hotel_rate * travelers + airport_transfers * transfer_rate',
        variables: [
          { name: 'travelers',          label: 'Travelers',         role: 'quantity', min: 1, max: 10, hint: 'How many travelers?' },
          { name: 'hotel_nights',       label: 'Hotel nights',      role: 'time',     min: 0, max: 14, hint: 'How many hotel nights needed?' },
          { name: 'airport_transfers',  label: 'Airport transfers', role: 'quantity', min: 0, max: 10, hint: 'How many airport transfers?' },
        ],
        constants: { hotel_rate: 180, transfer_rate: 45 },
        imageUrl: '',
        developerNote: '',
      },
    ];

    for (const p of products) {
      await ctx.db.insert('merchantProducts', p);
    }

    return { seeded: true, count: products.length };
  },
});

// Seeds the three products GuestOps needs for the live demo (AC repair,
// car rental, cleaning). Idempotent — checks for demo_enabled marker first.
export const seedDemoProducts = mutation({
  args: { adminKey: v.string() },
  handler: async (ctx, args) => {
    assertTrustedServer(args.adminKey);
    const existing = await ctx.db
      .query('merchantProducts')
      .filter((q) => q.eq(q.field('demo_enabled'), true))
      .first();

    if (existing) {
      return { seeded: false, reason: 'demo products already present' };
    }

    const demo = [
      {
        storeName: 'Dubai Home Services',
        storeLocation: 'Dubai, UAE',
        productName: 'AC & HVAC Repair',
        productCategory: 'Property Maintenance',
        subCategory: 'HVAC',
        unit: 'per visit',
        baseRate: 180,
        currency: 'AED',
        // urgency_level 1-3 (default 2); after_hours adds flat AED 120
        formula: 'baseRate * urgency_level + after_hours * 120',
        variables: [
          { name: 'urgency_level', label: 'Urgency', role: 'modifier', min: 1, max: 3, hint: '1=standard, 2=same day, 3=emergency' },
          { name: 'after_hours',   label: 'After hours', role: 'modifier', min: 0, max: 1, hint: '1 if after 6 pm or before 8 am' },
        ],
        constants: null,
        imageUrl: '',
        developerNote: 'Demo product — GuestOps AC repair flow',
        demo_enabled: true,
      },
      {
        storeName: 'Dubai Drive Rentals',
        storeLocation: 'Dubai, UAE',
        productName: 'Toyota Camry Rental',
        productCategory: 'Car Rental',
        subCategory: 'Sedan',
        unit: 'per day',
        baseRate: 250,
        currency: 'AED',
        formula: 'baseRate * days',
        variables: [
          { name: 'days', label: 'Days', role: 'time', min: 1, max: 30, hint: 'How many days?' },
        ],
        constants: null,
        imageUrl: '',
        developerNote: 'Demo product — GuestOps car rental flow',
        demo_enabled: true,
      },
      {
        storeName: 'Dubai Clean Co',
        storeLocation: 'Dubai, UAE',
        productName: 'Apartment Deep Clean',
        productCategory: 'Cleaning',
        subCategory: 'Deep Clean',
        unit: 'per clean',
        baseRate: 150,
        currency: 'AED',
        formula: 'baseRate * bedrooms + supplies_fee',
        variables: [
          { name: 'bedrooms', label: 'Bedrooms', role: 'quantity', min: 1, max: 6, hint: 'How many bedrooms?' },
        ],
        constants: { supplies_fee: 50 },
        imageUrl: '',
        developerNote: 'Demo product — GuestOps cleaning flow',
        demo_enabled: true,
      },
    ];

    for (const p of demo) {
      await ctx.db.insert('merchantProducts', p);
    }

    return { seeded: true, count: demo.length };
  },
});
