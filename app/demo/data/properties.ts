export type StandingPolicy = {
  autoApproveUnderAED: number;
  preferredVendors: string[];
  quietHours: { start: string; end: string };
};

export type Property = {
  id: string;
  name: string;
  location: string;
  type: string;
  status: 'occupied' | 'vacant' | 'cleaning' | 'maintenance';
  standingPolicy: StandingPolicy;
};

export const properties: Property[] = [
  {
    id: 'prop-001',
    name: 'Marina Heights 2304',
    location: 'Dubai Marina',
    type: '2BR Apartment',
    status: 'occupied',
    standingPolicy: {
      autoApproveUnderAED: 1000,
      preferredVendors: ['ServiceMarket', 'Justmop'],
      quietHours: { start: '22:00', end: '08:00' },
    },
  },
  {
    id: 'prop-002',
    name: 'Palm Villa 17',
    location: 'Palm Jumeirah',
    type: '4BR Villa',
    status: 'vacant',
    standingPolicy: {
      autoApproveUnderAED: 1500,
      preferredVendors: ['ServiceMarket', 'Hitches & Glitches'],
      quietHours: { start: '23:00', end: '07:00' },
    },
  },
  {
    id: 'prop-003',
    name: 'Downtown Loft 1102',
    location: 'Downtown Dubai',
    type: '1BR Loft',
    status: 'cleaning',
    standingPolicy: {
      autoApproveUnderAED: 1000,
      preferredVendors: ['Justmop'],
      quietHours: { start: '22:00', end: '09:00' },
    },
  },
  {
    id: 'prop-004',
    name: 'JBR Beach Residence 805',
    location: 'Jumeirah Beach Residence',
    type: '3BR Apartment',
    status: 'maintenance',
    standingPolicy: {
      autoApproveUnderAED: 1000,
      preferredVendors: ['Hitches & Glitches', 'ServiceMarket'],
      quietHours: { start: '22:00', end: '08:00' },
    },
  },
  {
    id: 'prop-005',
    name: 'Business Bay Studio 612',
    location: 'Business Bay',
    type: 'Studio',
    status: 'occupied',
    standingPolicy: {
      autoApproveUnderAED: 1000,
      preferredVendors: ['Justmop', 'ServiceMarket'],
      quietHours: { start: '23:00', end: '08:00' },
    },
  },
];
