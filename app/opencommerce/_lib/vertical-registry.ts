/* ------------------------------------------------------------------ */
/*  VERTICAL REGISTRY — authoring metadata above OpenCommerce Core.    */
/*                                                                     */
/*  A vertical shapes onboarding language and suggests capability      */
/*  packs. It is not a runtime discriminator: resolver, Quote, Session, */
/*  Mandate and execution code must never branch on these identifiers. */
/*                                                                     */
/*  Identifiers intentionally remain strings rather than a Core enum.  */
/*  Adding a vertical extends this application registry without        */
/*  changing the commerce domain or any issued artifact.               */
/* ------------------------------------------------------------------ */

export type CapabilityPackDefinition = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** Suggested during onboarding; merchants may enable or disable it later. */
  readonly enabled_by_default: boolean;
};

export type VerticalDefinition = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly onboarding: {
    readonly merchant_noun: string;
    readonly example: string;
  };
  readonly capability_packs: readonly CapabilityPackDefinition[];
};

const LODGING: VerticalDefinition = {
  id: 'lodging',
  label: 'Lodging',
  description: 'Hotels, guesthouses, serviced stays and other accommodation businesses.',
  onboarding: {
    merchant_noun: 'property or lodging business',
    example: 'Rooms, stay packages, transfers and guest experiences',
  },
  capability_packs: [
    {
      id: 'lodging.stays',
      label: 'Rooms & stays',
      description: 'Author room types, stay options and lodging policies.',
      enabled_by_default: true,
    },
    {
      id: 'lodging.experiences',
      label: 'Guest experiences',
      description: 'Configure optional excursions, activities and stay add-ons.',
      enabled_by_default: false,
    },
    {
      id: 'lodging.transfers',
      label: 'Transfers',
      description: 'Configure airport or local transfer offerings.',
      enabled_by_default: false,
    },
  ],
};

const FOOD: VerticalDefinition = {
  id: 'food',
  label: 'Food',
  description: 'Restaurants, cafés, kitchens and other prepared-food businesses.',
  onboarding: {
    merchant_noun: 'food business',
    example: 'Menus, meal options, fulfilment choices and food policies',
  },
  capability_packs: [
    {
      id: 'food.menu',
      label: 'Menu',
      description: 'Author menu items, choices and food-specific policies.',
      enabled_by_default: true,
    },
    {
      id: 'food.fulfilment',
      label: 'Fulfilment configuration',
      description: 'Capture delivery or pickup configuration metadata.',
      enabled_by_default: false,
    },
    {
      id: 'food.reservations',
      label: 'Reservations',
      description: 'Capture table-reservation configuration metadata.',
      enabled_by_default: false,
    },
  ],
};

const SHOPPING: VerticalDefinition = {
  id: 'shopping',
  label: 'Shopping',
  description: 'Retailers and product businesses selling physical goods.',
  onboarding: {
    merchant_noun: 'shop or retail business',
    example: 'Products, collections, fulfilment choices and store policies',
  },
  capability_packs: [
    {
      id: 'shopping.catalog',
      label: 'Product catalog',
      description: 'Author products, options and retail policies.',
      enabled_by_default: true,
    },
    {
      id: 'shopping.fulfilment',
      label: 'Fulfilment configuration',
      description: 'Capture delivery, shipping or pickup configuration metadata.',
      enabled_by_default: false,
    },
    {
      id: 'shopping.returns',
      label: 'Returns',
      description: 'Capture return and exchange policy metadata.',
      enabled_by_default: false,
    },
  ],
};

export const VERTICAL_DEFINITIONS: readonly VerticalDefinition[] = Object.freeze([
  LODGING,
  FOOD,
  SHOPPING,
]);

const verticalById = new Map(VERTICAL_DEFINITIONS.map((definition) => [definition.id, definition]));
const capabilityPackById = new Map(
  VERTICAL_DEFINITIONS.flatMap((definition) => definition.capability_packs)
    .map((pack) => [pack.id, pack]),
);

export function verticalDefinition(id: string): VerticalDefinition | undefined {
  return verticalById.get(id);
}

export function capabilityPackDefinition(id: string): CapabilityPackDefinition | undefined {
  return capabilityPackById.get(id);
}

export function defaultCapabilityPacks(verticalId: string): readonly string[] {
  return verticalDefinition(verticalId)?.capability_packs
    .filter((pack) => pack.enabled_by_default)
    .map((pack) => pack.id) ?? [];
}

/**
 * Canonicalize persisted capability metadata. Unknown packs are dropped so
 * old clients cannot manufacture runtime capability claims. Registry order
 * makes profile equality stable regardless of checkbox interaction order.
 */
export function normalizeCapabilityPacks(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const selected = new Set(
    value.filter((candidate): candidate is string => (
      typeof candidate === 'string' && capabilityPackById.has(candidate)
    )),
  );
  return [...capabilityPackById.keys()].filter((id) => selected.has(id));
}
