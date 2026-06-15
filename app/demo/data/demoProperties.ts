// Canonical property list for the demo check-in flow. Each entry carries the
// standing-policy auto-approve limit (preserved from data/properties.ts) so the
// GuestOps agent flow keeps the exact same approval behaviour after check-in.

export type DemoProperty = {
  id: string;
  name: string;
  type: string;
  location: string;
  image: string;
  description: string;
  /** Standing-policy auto-approve ceiling in AED. Do not change these values. */
  autoApproveUnderAED: number;
};

export const DEMO_PROPERTIES: DemoProperty[] = [
  {
    id: 'marina-2304',
    name: 'Marina Heights 2304',
    type: '2BR Apartment',
    location: 'Dubai Marina',
    image: '/dubai-marina.jpg',
    description: 'Stunning marina views, fully furnished',
    autoApproveUnderAED: 1000,
  },
  {
    id: 'palm-villa-17',
    name: 'Palm Villa 17',
    type: '3BR Villa',
    location: 'Palm Jumeirah',
    image: '/palm-jumeirah.jpg',
    description: 'Private pool, beachfront access',
    autoApproveUnderAED: 1500,
  },
  {
    id: 'downtown-1102',
    name: 'Downtown Loft 1102',
    type: '1BR Apartment',
    location: 'Burj Khalifa District',
    image: '/downtown-dubai.jpg',
    description: 'Burj Khalifa views, heart of downtown',
    autoApproveUnderAED: 1000,
  },
  {
    id: 'jbr-805',
    name: 'JBR Beach Residence 805',
    type: 'Studio',
    location: 'Jumeirah Beach',
    image: '/business-bay.jpg',
    description: 'Steps from the beach, walk to The Walk',
    autoApproveUnderAED: 1000,
  },
];

export type GuestSession = {
  propertyId: string;
  propertyName: string;
  propertyType: string;
  propertyLocation: string;
  propertyImage: string;
  guestName: string;
  nights: number;
  checkInTime: string; // ISO
  currentDay: number;
  totalDays: number;
};

export function findDemoProperty(id: string): DemoProperty | undefined {
  return DEMO_PROPERTIES.find((p) => p.id === id);
}

/** Standing-policy ceiling for a property id (fallback 1000 AED). */
export function autoApproveLimitFor(id: string): number {
  return findDemoProperty(id)?.autoApproveUnderAED ?? 1000;
}

export const SESSION_KEY = 'zolofy_guest_session';
export const CHAT_KEY = 'zolofy_chat_messages';
export const PROOF_KEY = 'zolofy_current_proof';
export const DISPATCH_KEY = 'zolofy_dispatch_status';
export const ONBOARDED_KEY = 'zolofy_onboarded';
