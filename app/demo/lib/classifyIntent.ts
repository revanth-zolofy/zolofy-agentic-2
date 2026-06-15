export type Intent = {
  category: string;
  label: string;
  confidence: 'high' | 'low';
  kind: 'service' | 'property_issue' | 'booking';
};

type ProductVariable = {
  name: string;
  label?: string;
  role: string;
  min: number;
  max: number;
  hint: string;
};

const INTENT_MAP: Array<{
  keywords: string[];
  category: string;
  label: string;
  kind: Intent['kind'];
}> = [
  {
    keywords: [
      'ac',
      'a/c',
      'air con',
      'aircon',
      'hvac',
      'wifi',
      'wi-fi',
      'internet',
      'lock',
      'locksmith',
      'locked out',
      'flush',
      'toilet',
      'plumb',
      'leak',
      'water',
      'electrical',
      'electric',
      'power',
      'outlet',
      'socket',
      'not working',
      'broken',
      'maintenance',
      'repair',
      'urgent',
    ],
    category: 'maintenance',
    label: 'Stay Help',
    kind: 'property_issue',
  },
  {
    keywords: ['clean', 'mop', 'sweep', 'tidy', 'vacuum', 'dust', 'scrub', 'housekeep'],
    category: 'cleaning',
    label: 'Cleaning',
    kind: 'service',
  },
  {
    keywords: ['grocer', 'restock', 'milk', 'eggs', 'bread', 'kitchen', 'pantry', 'essentials', 'food', 'supply'],
    category: 'grocery',
    label: 'Groceries',
    kind: 'service',
  },
  {
    keywords: ['laundry', 'wash', 'clothes', 'linen', 'iron', 'dry clean'],
    category: 'laundry',
    label: 'Laundry',
    kind: 'service',
  },
  {
    keywords: [
      'taxi',
      'car',
      'rental',
      'ride',
      'airport',
      'pickup',
      'transport',
      'drive',
      'transfer',
      'drop',
      'camry',
      'luxury travel',
    ],
    category: 'transport',
    label: 'Transport',
    kind: 'booking',
  },
  {
    keywords: ['breakfast', 'lunch', 'dinner', 'restaurant', 'meal', 'dining', 'order food', 'catering'],
    category: 'dining',
    label: 'Dining',
    kind: 'service',
  },
  {
    keywords: ['experience', 'tour', 'desert', 'activity', 'excursion', 'cruise', 'safari', 'adventure'],
    category: 'experiences',
    label: 'Experience',
    kind: 'booking',
  },
];

// Short (2-3 char) terms must match on word boundaries to avoid false positives
// like "ac" inside "package"/"vacuum" or "tv" inside "festival".
const SHORT_TERMS = new Set(['ac', 'tv', 'wc']);

export type ProductSearchFields = {
  productName: string;
  productCategory: string;
  subCategory?: string | null;
  storeLocation?: string;
  storeName?: string;
};

export function productMatchesKeywords(
  product: ProductSearchFields,
  keywords: string[]
): boolean {
  const fields = [
    product.productName,
    product.productCategory,
    product.subCategory ?? '',
    product.storeLocation ?? '',
    product.storeName ?? '',
  ].map((f) => f.toLowerCase());

  return keywords.some((kw) => {
    const k = kw.toLowerCase();
    // Use word-boundary matching for short terms to prevent 'ac' matching
    // inside 'spectacular', 'package', 'activities', etc.
    return fields.some((field) => matchesKeyword(field, k));
  });
}

/** Category terms that identify a property maintenance/service product. */
export const MAINTENANCE_CATEGORY_TERMS = [
  'property management',
  'maintenance',
  'hvac',
  'plumbing',
  'electrical',
  'locksmith',
  'cleaning',
];

/** Category terms that identify a travel/booking/experience product. */
export const BOOKING_CATEGORY_TERMS = [
  'luxury travel',
  'trip planning',
  'activities',
  'car rental',
  'experiences',
  'event',
  'cruise',
  'beach',
  'hotel',
  'business',
];

export function findProduct<T extends ProductSearchFields>(
  products: T[],
  keywords: string[]
): T | undefined {
  return products.find((p) => productMatchesKeywords(p, keywords));
}

export function findProducts<T extends ProductSearchFields>(
  products: T[],
  keywords: string[]
): T[] {
  return products.filter((p) => productMatchesKeywords(p, keywords));
}

/** Car / transport rental products — fuzzy across name, category, subcategory. */
export const TRANSPORT_PRODUCT_KEYWORDS = [
  'luxury',
  'travel',
  'transport',
  'rental',
  'car',
  'camry',
  'drive',
  'ride',
  'transfer',
];

/** Cleaning products — may live under Property Management, not a Cleaning category. */
export const CLEANING_PRODUCT_KEYWORDS = ['clean', 'cleaning', 'housekeep', 'mop', 'deep clean'];

export function defaultBedroomsFromPropertyType(propertyType: string): number {
  const match = propertyType.match(/(\d+)\s*br\b/i);
  return match ? parseInt(match[1], 10) : 2;
}

export function extractBedrooms(text: string): number | null {
  const patterns = [
    /\b(\d+)\s*(?:bed(?:room)?s?|br)\b/i,
    /\b(?:bed(?:room)?s?|br)\s*[:=]?\s*(\d+)\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return parseInt(match[1], 10);
  }
  if (/^\s*\d+\s*$/.test(text.trim())) {
    const n = parseInt(text.trim(), 10);
    if (n >= 1 && n <= 20) return n;
  }
  return null;
}

export function matchesKeyword(text: string, keyword: string): boolean {
  if (SHORT_TERMS.has(keyword)) {
    return new RegExp(`\\b${keyword}\\b`, 'i').test(text);
  }
  return text.includes(keyword);
}

export function classifyIntent(text: string): Intent | null {
  const lower = text.toLowerCase();
  for (const intent of INTENT_MAP) {
    if (intent.keywords.some((kw) => matchesKeyword(lower, kw))) {
      return { ...intent, confidence: 'high' };
    }
  }
  return null;
}

export function extractQuantity(text: string): number | null {
  const match = text.match(/\b(\d+(?:\.\d+)?)\b/);
  return match ? parseFloat(match[1]) : null;
}

export function clampToVariable(
  value: number,
  variable: { min: number; max: number }
): number {
  return Math.min(variable.max, Math.max(variable.min, value));
}

export function isPropertyIssueIntent(intent: Intent | null): boolean {
  return intent?.kind === 'property_issue';
}

export function extractBudgetAED(text: string): number | null {
  const lower = text.toLowerCase();
  const patterns = [
    /(?:under|below|less than|within|max(?:imum)?|budget(?: of)?|<=)\s*(?:aed|dh)?\s*(\d+(?:\.\d+)?)/i,
    /(?:aed|dh)\s*(\d+(?:\.\d+)?)\s*(?:or less|max(?:imum)?|budget|cap)?/i,
    /(\d+(?:\.\d+)?)\s*(?:aed|dh)\s*(?:or less|max(?:imum)?|budget|cap)?/i,
  ];

  for (const pattern of patterns) {
    const match = lower.match(pattern);
    if (match) return parseFloat(match[1]);
  }
  return null;
}

export function extractDurationDays(text: string): number | null {
  const match = text.match(/\b(\d+(?:\.\d+)?)\s*(?:day|days|night|nights)\b/i);
  return match ? parseFloat(match[1]) : null;
}

export function extractDurationHours(text: string): number | null {
  const match = text.match(/\b(\d+(?:\.\d+)?)\s*(?:hour|hours|hr|hrs)\b/i);
  return match ? parseFloat(match[1]) : null;
}

export type DeriveVariablesOptions = {
  defaultBedrooms?: number;
};

export function deriveVariablesFromText(
  text: string,
  variables: ProductVariable[],
  options?: DeriveVariablesOptions
): Record<string, number> {
  const quantity = extractQuantity(text);
  const days = extractDurationDays(text);
  const hours = extractDurationHours(text);
  const bedrooms = extractBedrooms(text);
  const result: Record<string, number> = {};

  for (const variable of variables) {
    const descriptor = [
      variable.name,
      variable.label,
      variable.role,
      variable.hint,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    let raw: number | null = null;

    if (days != null && /\b(day|days|night|nights|duration)\b/.test(descriptor)) {
      raw = days;
    } else if (hours != null && /\b(hour|hours|hr|hrs|duration)\b/.test(descriptor)) {
      raw = hours;
    } else if (
      bedrooms != null &&
      /\b(bed|beds|bedroom|bedrooms|br|room|rooms)\b/.test(descriptor)
    ) {
      raw = bedrooms;
    } else if (
      quantity != null &&
      /\b(qty|quantity|count|unit|units|person|people|guest|guests|ride|rides)\b/.test(descriptor)
    ) {
      raw = quantity;
    } else if (variable.name === 'urgency_level') {
      raw = 2;
    } else if (variable.name === 'after_hours') {
      raw = 0;
    } else if (variable.name === 'unit_count') {
      raw = 1;
    } else if (
      options?.defaultBedrooms != null &&
      /\b(bed|beds|bedroom|bedrooms|br)\b/.test(descriptor)
    ) {
      raw = options.defaultBedrooms;
    }

    result[variable.name] = clampToVariable(raw ?? (variable.min + variable.max) / 2, variable);
  }

  return result;
}

/**
 * Aligns variable names to what the formula actually uses.
 * Handles mismatches like `rental_days` (variable) vs `days` (formula identifier).
 * Also injects constants so the server-side evaluator can see them.
 */
export function alignVariablesToFormula(
  formula: string,
  variables: Record<string, number>,
  constants?: Record<string, number> | null
): Record<string, number> {
  const result: Record<string, number> = { ...variables };

  // Inject constants first so they can be overridden by variables
  if (constants) {
    for (const [key, val] of Object.entries(constants)) {
      if (!(key in result)) result[key] = val;
    }
  }

  // Extract identifiers from the formula (exclude Math built-ins)
  const formulaIds = (formula.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? []).filter(
    (id) => !/^(Math|min|max|floor|ceil|round|abs|pow|sqrt|log|exp)$/.test(id)
  );

  // For each formula identifier not already satisfied, try to find a variable alias.
  // Strategy: a variable `rental_days` aliases formula identifier `days` because
  // `rental_days.endsWith('_days')`. More generally: match by suffix after last `_`.
  for (const id of formulaIds) {
    if (id in result) continue;
    const aliasKey = Object.keys(variables).find((k) => {
      if (k === id) return true;
      // suffix match: rental_days → days
      const lastSegment = k.split('_').pop() ?? k;
      if (lastSegment === id) return true;
      // prefix match: days_count → days
      const firstSegment = k.split('_')[0];
      if (firstSegment === id) return true;
      return false;
    });
    if (aliasKey !== undefined) {
      result[id] = variables[aliasKey];
    }
  }

  return result;
}

// Host intent classification

export type HostIntent = 'dispatch' | 'approve' | 'status';

const HOST_APPROVE = ['approve', 'confirm', 'yes', 'authorise', 'authorize', 'allow', 'proceed'];
const HOST_DISPATCH = [
  'dispatch', 'fix', 'repair', 'send', 'schedule', 'maintenance',
  'plumb', 'electric', 'ac', 'air con', 'leak', 'broke', 'broken', 'issue',
  'vendor', 'technician', 'service',
];
const HOST_STATUS = ['status', 'summary', 'update', 'report', 'overview', 'show', 'list', 'portfolio'];

export function classifyHostIntent(text: string): HostIntent | null {
  const lower = text.toLowerCase();
  if (HOST_APPROVE.some((kw) => lower.includes(kw))) return 'approve';
  if (HOST_DISPATCH.some((kw) => lower.includes(kw))) return 'dispatch';
  if (HOST_STATUS.some((kw) => lower.includes(kw))) return 'status';
  return null;
}

export function matchPropertyName(text: string, names: string[]): string | null {
  const lower = text.toLowerCase();
  return names.find((n) => lower.includes(n.toLowerCase())) ?? null;
}
