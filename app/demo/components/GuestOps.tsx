'use client';

import { Car, Sparkles, Wrench } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { type ChatMessage } from './AgentChat';
import GuestDispatchCard from './GuestDispatchCard';
import SiriInput from './SiriInput';
import {
  autoApproveLimitFor,
  CHAT_KEY,
  DISPATCH_KEY,
  type GuestSession,
} from '../data/demoProperties';
import {
  type DemoProduct,
  type ResolvePriceResult,
  useZolofyMCP,
} from '../hooks/useZolofyMCP';
import {
  BOOKING_CATEGORY_TERMS,
  CLEANING_PRODUCT_KEYWORDS,
  MAINTENANCE_CATEGORY_TERMS,
  TRANSPORT_PRODUCT_KEYWORDS,
  alignVariablesToFormula,
  classifyIntent,
  clampToVariable,
  defaultBedroomsFromPropertyType,
  deriveVariablesFromText,
  extractBedrooms,
  extractBudgetAED,
  extractDurationDays,
  extractQuantity,
  findProduct,
  findProducts,
  isPropertyIssueIntent,
  matchesKeyword,
  productMatchesKeywords,
  type Intent,
} from '../lib/classifyIntent';
import { useDemoContext } from '../context/DemoContext';

const SUGGESTIONS = ['AC repair', 'Car rental', 'Cleaning'];

const SUGGESTION_PILLS = [
  { icon: <Wrench size={13} />, label: 'AC repair' },
  { icon: <Car size={13} />, label: 'Car rental' },
  { icon: <Sparkles size={13} />, label: 'Cleaning' },
];

type ConversationTopic = 'ac_repair' | 'car_rental' | 'cleaning' | 'other';

type QuoteSelection = {
  product: DemoProduct;
  variables: Record<string, number>;
  priceResult: ResolvePriceResult;
};

type PendingQuote = {
  fullContext: string;
  flowType: 'property_issue' | 'booking_budget' | 'service' | 'cleaning';
  intent: Intent;
  serviceLabel: string;
  match?: DemoProduct;
  selected?: QuoteSelection;
  variables?: Record<string, number>;
  priceResult?: ResolvePriceResult;
  budgetAED?: number;
  durationDays?: number;
  pickupSlot?: string;
};

type SlotOption = {
  id: 'earliest' | 'scheduled';
  icon: string;
  title: string;
  label: string;
};

type PendingFlow =
  | { stage: 'clarifying'; topic: ConversationTopic; seedText: string }
  | { stage: 'bedrooms'; fullContext: string }
  | { stage: 'slot'; quote: PendingQuote; slots: SlotOption[] }
  | { stage: 'confirming'; quote: PendingQuote };

/** Booking-type flows let the guest pick a time slot. Property issues are urgent. */
function flowNeedsSlot(flowType: PendingQuote['flowType']): boolean {
  return flowType === 'booking_budget' || flowType === 'cleaning';
}

function formatSlot(d: Date): string {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const slotDay = new Date(d);
  slotDay.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((slotDay.getTime() - startOfToday.getTime()) / 86400000);
  const prefix =
    dayDiff <= 0 ? 'Today' : dayDiff === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'long' });
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${prefix} ${time}`;
}

function computeSlots(): SlotOption[] {
  const now = new Date();
  const hour = now.getHours();

  // Earliest available: today + 2h (rounded to the hour) when it's before 8pm,
  // otherwise the first morning slot tomorrow. Never lands in quiet hours.
  const earliest = new Date(now);
  if (hour < 20) {
    earliest.setHours(hour + 2, 0, 0, 0);
  } else {
    earliest.setDate(now.getDate() + 1);
    earliest.setHours(9, 0, 0, 0);
  }

  // Scheduled: tomorrow 10:00 AM.
  const scheduled = new Date(now);
  scheduled.setDate(now.getDate() + 1);
  scheduled.setHours(10, 0, 0, 0);

  return [
    { id: 'earliest', icon: '⚡', title: 'Earliest available', label: formatSlot(earliest) },
    { id: 'scheduled', icon: '📅', title: 'Schedule for later', label: formatSlot(scheduled) },
  ];
}

function slotPrompt(quote: PendingQuote): string {
  return quote.flowType === 'cleaning'
    ? 'When would you like the cleaning?'
    : 'When would you like pickup?';
}

const BEDROOMS_QUESTION = 'How many bedrooms does your place have?';

const CLARIFYING_QUESTIONS: Record<ConversationTopic, string> = {
  ac_repair:
    "What's happening with the AC? Is it not cooling, making a noise, or something else?",
  car_rental: 'How many days do you need the car, and when would you like pickup?',
  cleaning:
    'What type of cleaning do you need — a standard clean or deep clean before checkout?',
  other: 'Can you tell me a bit more about what you need?',
};

let msgCounter = 0;
// Visual-only: remember when each message was created so bubbles can show a
// timestamp without changing the ChatMessage shape or any flow logic.
const msgTimes = new Map<string, string>();
function mkId() {
  const id = `msg-${++msgCounter}`;
  msgTimes.set(id, new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
  return id;
}

function vendorDisplayName(product: DemoProduct): string {
  return product.storeName || product.storeLocation;
}

function hostWillArrangeMessage(service: string): string {
  return `I'll let your host know you'd like ${service} arranged. They'll follow up with you shortly.`;
}

function bookingUnavailableMessage(service: string): string {
  return `I don't have ${service} set up right now. I'll flag this for your host — they may be able to arrange something.`;
}

// ─── Product pool helpers ─────────────────────────────────────────────────────
// Separate the catalog into maintenance vs booking pools BEFORE any keyword
// search so that 'ac' in "spectacular" or "activities" never contaminates
// a property-issue lookup.

function categoryBlob(p: DemoProduct): string {
  return `${p.productCategory} ${p.subCategory ?? ''}`.toLowerCase();
}

function isMaintenanceProduct(p: DemoProduct): boolean {
  const blob = categoryBlob(p);
  return MAINTENANCE_CATEGORY_TERMS.some((t) => blob.includes(t));
}

function isBookingProduct(p: DemoProduct): boolean {
  const blob = categoryBlob(p);
  return BOOKING_CATEGORY_TERMS.some((t) => blob.includes(t));
}

// ─── Issue matcher ────────────────────────────────────────────────────────────

function findPropertyIssueProduct(products: DemoProduct[], text: string): DemoProduct | undefined {
  const lower = text.toLowerCase();

  // Restrict search to maintenance-category products only
  const pool = products.filter(isMaintenanceProduct);

  // Map user symptom text to the product keyword group that should handle it.
  // Each rule: textTerms checked against user input, productKeywords searched
  // in product fields using word-boundary-aware matching.
  const rules: Array<{ textTerms: string[]; productKeywords: string[] }> = [
    {
      textTerms: ['ac', 'hvac', 'cool', 'hot', 'air con', 'aircon', 'temperature', 'heat'],
      productKeywords: ['ac', 'hvac', 'air', 'cool'],
    },
    {
      textTerms: ['plumb', 'water', 'leak', 'tap', 'toilet', 'flush', 'pipe', 'sink', 'drain'],
      productKeywords: ['plumb', 'water', 'pipe'],
    },
    {
      textTerms: ['electric', 'power', 'light', 'outlet', 'socket', 'wiring'],
      productKeywords: ['electrical', 'electric', 'power'],
    },
    {
      textTerms: ['lock', 'key', 'door', 'access', 'locked out'],
      productKeywords: ['locksmith', 'lock', 'key'],
    },
    {
      textTerms: ['clean', 'dirt', 'maid', 'sweep', 'vacuum', 'dust', 'linen'],
      productKeywords: ['clean', 'maid', 'housekeep'],
    },
  ];

  for (const rule of rules) {
    if (!rule.textTerms.some((term) => matchesKeyword(lower, term))) continue;
    const match = findProduct(pool, rule.productKeywords);
    if (match) return match;
  }

  // Generic maintenance fallback — still restricted to the maintenance pool
  const genericTerms = ['maintenance', 'repair', 'fix', 'broken', 'not working'];
  if (genericTerms.some((t) => lower.includes(t))) {
    return pool.find((p) => !productMatchesKeywords(p, CLEANING_PRODUCT_KEYWORDS));
  }

  // No match — caller will show a graceful "not available" message
  return undefined;
}

// ─── Cleaning matcher ─────────────────────────────────────────────────────────

function findCleaningProduct(products: DemoProduct[]): DemoProduct | undefined {
  const pool = products.filter(isMaintenanceProduct);
  return findProduct(pool, CLEANING_PRODUCT_KEYWORDS);
}

// ─── Booking matcher ──────────────────────────────────────────────────────────

function findBookingProducts(products: DemoProduct[], text?: string): DemoProduct[] {
  // Restrict search to booking-category products only — never pull in
  // maintenance/property-management products for a transport query.
  const pool = products.filter(isBookingProduct);

  const byKeyword = findProducts(pool, TRANSPORT_PRODUCT_KEYWORDS);
  if (byKeyword.length > 0) return byKeyword;

  // Fallback: if the user text is clearly about a vehicle, widen the net
  // within the booking pool (not the whole catalog).
  if (!text) return [];
  const lower = text.toLowerCase();
  const carWords = ['car', 'vehicle', 'drive', 'rental', 'camry', 'toyota', 'suv', 'sedan'];
  if (!carWords.some((w) => lower.includes(w))) return [];

  return pool.filter((p) => {
    const blob = categoryBlob(p) + ' ' + p.productName.toLowerCase() + ' ' + p.storeName.toLowerCase();
    return carWords.some((w) => blob.includes(w));
  });
}

function needsBedroomsQuestion(fullContext: string): boolean {
  const intent = classifyIntent(fullContext);
  return intent?.category === 'cleaning' && extractBedrooms(fullContext) == null;
}

function isStarterPhrase(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return SUGGESTIONS.some(
    (s) =>
      normalized === s.toLowerCase() ||
      normalized === `i need ${s.toLowerCase()}` ||
      normalized === `${s.toLowerCase()} please`
  );
}

function detectTopic(text: string, intent: Intent | null): ConversationTopic {
  const lower = text.toLowerCase();
  if (
    lower.includes('car') ||
    lower.includes('rental') ||
    lower.includes('camry') ||
    lower.includes('transport') ||
    intent?.category === 'transport'
  ) {
    return 'car_rental';
  }
  if (lower.includes('clean') || intent?.category === 'cleaning') return 'cleaning';
  if (
    lower.includes('ac') ||
    lower.includes('hvac') ||
    lower.includes('repair') ||
    isPropertyIssueIntent(intent)
  ) {
    return 'ac_repair';
  }
  return 'other';
}

function isVagueMessage(text: string, intent: Intent | null): boolean {
  if (isStarterPhrase(text)) return true;

  const lower = text.trim().toLowerCase();

  if (isPropertyIssueIntent(intent) || matchesKeyword(lower, 'ac') || matchesKeyword(lower, 'hvac')) {
    const specificSymptoms = [
      'not cooling',
      'no cool',
      "isn't cooling",
      'making a noise',
      'loud',
      'leak',
      'smell',
      'freezing',
      "won't turn",
      'hot air',
      'warm air',
      'water dripping',
    ];
    if (specificSymptoms.some((s) => lower.includes(s))) return false;
    if (/ac.*not working/i.test(lower) || lower === 'ac not working') return true;
    return lower.length < 40;
  }

  if (intent?.category === 'transport' || lower.includes('car')) {
    return extractDurationDays(text) == null;
  }

  if (intent?.category === 'cleaning' || lower.includes('clean')) {
    if (lower.includes('deep') || lower.includes('standard') || lower.includes('checkout')) {
      return false;
    }
    return true;
  }

  return false;
}

function stripConfirmationPrefix(text: string): string {
  return text
    .replace(
      /^(yes|yeah|yep|sure|ok|okay|go ahead|please|confirm|book the|book|proceed)\b[,\s]*/gi,
      ''
    )
    .trim();
}

function isConfirmation(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return (
    /^(yes|yeah|yep|sure|ok|okay|go ahead|proceed|confirm|book it|please do|do it|sounds good)\b/.test(
      lower
    ) ||
    lower.includes('go ahead') ||
    lower.includes('yes please') ||
    lower.includes('book the')
  );
}

function isDecline(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /^(no|nope|cancel|stop|never mind|not now)\b/.test(lower);
}

function isSpecificAndConfirmed(text: string, intent: Intent | null): boolean {
  if (!isConfirmation(text) || !intent) return false;
  const remainder = stripConfirmationPrefix(text);
  if (!remainder) return false;
  return !isVagueMessage(remainder, classifyIntent(remainder) ?? intent);
}

type GuestDispatchStatus = {
  variant: 'technician' | 'request_sent' | 'host_pending';
  providerName?: string;
  etaMinutes?: number;
  serviceLabel?: string;
  detail?: string;
};

function confirmationPrompt(quote: PendingQuote): string {
  // Maintenance is the only path Zolofy can clear itself (standing policy),
  // so it's the only one that promises action. Everything else is a request
  // the host must approve — the agent never assumes who pays.
  if (quote.flowType === 'property_issue') {
    return "I'll send someone right away. Want me to go ahead?";
  }

  const icon =
    quote.flowType === 'cleaning' ? '🧹' : quote.flowType === 'booking_budget' ? '🚗' : '🛎️';

  const lines = ["Here's your booking:", `${icon} ${quote.serviceLabel}`];
  if (quote.pickupSlot) lines.push(`📅 ${quote.pickupSlot}`);
  if (quote.flowType === 'booking_budget' && quote.durationDays != null) {
    lines.push(`⏱ ${quote.durationDays} days`);
  }
  if (quote.flowType === 'booking_budget') {
    lines.push('📍 Pickup from your location');
  } else if (quote.flowType === 'cleaning') {
    lines.push('📍 At your place');
  }
  lines.push('', 'Shall I confirm this booking?');
  return lines.join('\n');
}

/** Detail line shown on the result card, e.g. "Pickup Today 3:00 PM · 3 days". */
function slotDetailLine(quote: PendingQuote): string | undefined {
  if (!quote.pickupSlot) return undefined;
  if (quote.flowType === 'booking_budget') {
    return quote.durationDays != null
      ? `Pickup ${quote.pickupSlot} · ${quote.durationDays} days`
      : `Pickup ${quote.pickupSlot}`;
  }
  if (quote.flowType === 'cleaning') {
    return `Cleaning ${quote.pickupSlot}`;
  }
  return quote.pickupSlot;
}

export default function GuestOps({
  session,
  greeting,
}: {
  session: GuestSession;
  greeting?: string;
}) {
  // Property is sourced from the active check-in session. The standing-policy
  // limit is looked up by id so the auto-approve logic is unchanged.
  const property = {
    id: session.propertyId,
    name: session.propertyName,
    location: session.propertyLocation,
    type: session.propertyType,
    standingPolicy: { autoApproveUnderAED: autoApproveLimitFor(session.propertyId) },
  };
  const mcp = useZolofyMCP();
  const { addIssue, addPendingApproval, addWorkOrder, setLatestProof, setPropertyState } =
    useDemoContext();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [dispatchStatus, setDispatchStatus] = useState<GuestDispatchStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingFlow, setPendingFlow] = useState<PendingFlow | null>(null);

  function addAgent(text: string) {
    setMessages((prev) => [...prev, { id: mkId(), role: 'agent', text }]);
  }

  // Restore chat + dispatch status on mount (keyed separately from the
  // check-in session object, which lives under zolofy_guest_session).
  useEffect(() => {
    try {
      const savedMsgs = sessionStorage.getItem(CHAT_KEY);
      if (savedMsgs) {
        const msgs = JSON.parse(savedMsgs) as ChatMessage[];
        if (Array.isArray(msgs) && msgs.length > 0) {
          setMessages(msgs);
          const maxId = msgs.reduce((max, m) => {
            const n = parseInt(m.id.replace('msg-', ''), 10);
            return isNaN(n) ? max : Math.max(max, n);
          }, 0);
          msgCounter = maxId;
        }
      }
      const savedDispatch = sessionStorage.getItem(DISPATCH_KEY);
      if (savedDispatch) {
        const parsed = JSON.parse(savedDispatch) as GuestDispatchStatus | null;
        if (parsed) setDispatchStatus(parsed);
      }
      // Seed the switch/welcome greeting only when there's no restored chat.
      if (!savedMsgs && greeting) {
        setMessages([{ id: mkId(), role: 'agent', text: greeting }]);
      }
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist messages on change
  useEffect(() => {
    try {
      sessionStorage.setItem(CHAT_KEY, JSON.stringify(messages));
    } catch {}
  }, [messages]);

  // Persist dispatch status on change
  useEffect(() => {
    try {
      sessionStorage.setItem(DISPATCH_KEY, JSON.stringify(dispatchStatus));
    } catch {}
  }, [dispatchStatus]);

  const buildQuote = useCallback(
    async (fullContext: string): Promise<{ quote: PendingQuote } | { error: string }> => {
      const intent = classifyIntent(fullContext);
      if (!intent) {
        return {
          error:
            "I didn't catch that. Try describing the issue, how many days you need a car, or what type of cleaning.",
        };
      }

      let catalog = await mcp.listProducts();
      if (!catalog) {
        addAgent('Having trouble reaching Merchant Lab. Retrying…');
        catalog = await mcp.listProducts();
      }
      if (!catalog) {
        return { error: "Still can't reach the catalog. Check your connection and try again." };
      }

      const allProducts = Object.values(catalog).flat();

      // FIX 4 — catalog visibility for debugging
      console.log('[GuestOps] CATALOG', allProducts.map((p) => ({
        name: p.productName,
        cat: p.productCategory,
        sub: p.subCategory,
      })));

      if (isPropertyIssueIntent(intent)) {
        const match = findPropertyIssueProduct(allProducts, fullContext);
        if (!match) {
          return {
            error:
              `I can help with that. Let me check what services are available… I don't have a ${intent.label.toLowerCase()} service configured right now. Your host has been notified.`,
          };
        }

        const variables = alignVariablesToFormula(
          match.formula,
          deriveVariablesFromText(fullContext, match.variables),
          match.constants
        );
        const priceResult = await mcp.resolvePrice(match._id, variables);
        if (!priceResult) {
          return { error: "I couldn't arrange that right now. Please try again in a moment." };
        }

        return {
          quote: {
            fullContext,
            flowType: 'property_issue',
            intent,
            serviceLabel: match.productName,
            match,
            variables,
            priceResult,
          },
        };
      }

      if (intent.category === 'cleaning') {
        const match = findCleaningProduct(allProducts);
        if (!match) {
          return { error: hostWillArrangeMessage('cleaning') };
        }

        const defaultBedrooms = defaultBedroomsFromPropertyType(property.type);
        const variables = alignVariablesToFormula(
          match.formula,
          deriveVariablesFromText(fullContext, match.variables, { defaultBedrooms }),
          match.constants
        );
        const priceResult = await mcp.resolvePrice(match._id, variables);
        if (!priceResult) {
          return { error: "I couldn't arrange that right now. Please try again in a moment." };
        }

        return {
          quote: {
            fullContext,
            flowType: 'cleaning',
            intent,
            serviceLabel: match.productName,
            match,
            variables,
            priceResult,
          },
        };
      }

      const explicitBudgetAED = extractBudgetAED(fullContext);
      if (intent.kind === 'booking' && extractDurationDays(fullContext) != null) {
        const candidates = findBookingProducts(allProducts, fullContext);
        if (candidates.length === 0) {
          return {
            error:
              "I don't have car rental available in the demo right now. Try AC repair or Cleaning.",
          };
        }

        const pricedOptions: QuoteSelection[] = [];
        for (const product of candidates) {
          const variables = alignVariablesToFormula(
            product.formula,
            deriveVariablesFromText(fullContext, product.variables),
            product.constants
          );
          const priceResult = await mcp.resolvePrice(product._id, variables);
          if (priceResult) pricedOptions.push({ product, variables, priceResult });
        }

        if (pricedOptions.length === 0) {
          return { error: bookingUnavailableMessage(intent.label.toLowerCase()) };
        }

        // Prefer AED offers, cheapest first. Only enforce a budget cap when the
        // user actually stated one — don't silently drop options otherwise.
        const sorted = [...pricedOptions].sort((a, b) => {
          const aFx = a.priceResult.currency === 'AED' ? 0 : 1;
          const bFx = b.priceResult.currency === 'AED' ? 0 : 1;
          return aFx - bFx || a.priceResult.price - b.priceResult.price;
        });
        const eligible =
          explicitBudgetAED != null
            ? sorted.filter(
                (option) =>
                  option.priceResult.currency === 'AED' &&
                  option.priceResult.price <= explicitBudgetAED
              )
            : sorted;
        const selected = eligible[0];

        if (!selected) {
          return {
            error: `Nothing fits under AED ${explicitBudgetAED}. The closest option is ${sorted[0].product.productName} at ${sorted[0].priceResult.currency} ${sorted[0].priceResult.price.toFixed(0)}.`,
          };
        }

        return {
          quote: {
            fullContext,
            flowType: 'booking_budget',
            intent,
            serviceLabel: selected.product.productName,
            selected,
            budgetAED: explicitBudgetAED ?? undefined,
            durationDays: extractDurationDays(fullContext) ?? undefined,
          },
        };
      }

      const serviceKeywords = [
        intent.category,
        intent.label.toLowerCase(),
        ...intent.category.split(/\s+/),
      ];
      const match = findProduct(allProducts, serviceKeywords);

      if (!match) {
        return { error: hostWillArrangeMessage(intent.label.toLowerCase()) };
      }

      const variables = alignVariablesToFormula(
        match.formula,
        deriveVariablesFromText(fullContext, match.variables),
        match.constants
      );

      const priceResult = await mcp.resolvePrice(match._id, variables);
      if (!priceResult) {
        return { error: "I couldn't arrange that right now. Please try again in a moment." };
      }

      return {
        quote: {
          fullContext,
          flowType: 'service',
          intent,
          serviceLabel: match.productName,
          match,
          variables,
          priceResult,
        },
      };
    },
    [mcp, property.type]
  );

  const executeQuote = useCallback(
    async (quote: PendingQuote) => {
      const text = quote.fullContext;

      if (
        quote.flowType === 'property_issue' &&
        quote.match &&
        quote.variables &&
        quote.priceResult
      ) {
        const match = quote.match;
        const variables = quote.variables;
        const priceResult = quote.priceResult;

        const trace = await mcp.createTrace({
          provider: match.storeName,
          vertical: 'property_service',
          user_intent: text,
          constraints: {
            property_id: property.id,
            property_name: property.name,
            issue_summary: text,
            standing_policy_limit_aed: property.standingPolicy.autoApproveUnderAED,
            ...(quote.pickupSlot ? { pickup_slot: quote.pickupSlot } : {}),
          },
          selected_items: [
            {
              product_id: match._id,
              product_name: match.productName,
              store_name: match.storeName,
              category: match.productCategory,
              sub_category: match.subCategory,
              variables,
              price: priceResult.price,
              currency: priceResult.currency,
            },
          ],
          cart_total: priceResult.price,
          currency: priceResult.currency,
          tool_plan: [
            { tool: 'list_products', source: '/api/demo/products' },
            { tool: 'resolve_price', productId: match._id, variables },
          ],
          requires_user_confirmation: true,
        });

        if (!trace) {
          addAgent("Something went wrong. Please try again in a moment.");
          return;
        }

        const policyLimit = property.standingPolicy.autoApproveUnderAED;
        const autoApprove = priceResult.currency === 'AED' && priceResult.price <= policyLimit;

        if (!autoApprove) {
          const pendingProof = {
            product: match.productName,
            vendor: match.storeName,
            variables,
            property_id: property.id,
            property: property.name,
            issue_summary: text,
            approval_source: 'explicit_user_confirmation',
            ...priceResult,
            ...trace,
          };

          setLatestProof(pendingProof);
          setDispatchStatus({
            variant: 'host_pending',
            serviceLabel: match.productName,
            detail: slotDetailLine(quote),
          });
          addPendingApproval({
            propertyId: property.id,
            propertyName: property.name,
            summary: `${match.productName}: ${text}`,
            amountAED: priceResult.price,
            mandateId: trace.trace_id,
            productId: match._id,
            variables,
          });
          addIssue({
            propertyId: property.id,
            property: property.name,
            summary: `Pending host approval: ${text}`,
            severity: 'medium',
            source: 'guest',
            traceId: trace.trace_id,
            amountAED: priceResult.price,
            currency: priceResult.currency,
            state: trace.status,
            proof: pendingProof,
          });
          addAgent("I've let your host know. They'll take it from here.");
          return;
        }

        const dispatch = await mcp.dispatchWorkOrder({
          mandate_id: trace.trace_id,
          property_id: property.id,
          approval_source: 'standing_policy',
          provider_channel: 'hostops_mock',
          issue_summary: text,
          scheduled_window: 'next available window',
        });

        if (!dispatch) {
          addAgent("Something went wrong. Please try again in a moment.");
          return;
        }

        const provider = dispatch.provider as { name?: string; eta_minutes?: number } | undefined;
        const dispatchId = dispatch.dispatch_id as string | undefined;
        const currentState = (dispatch.current_state as string | undefined) ?? 'PROVIDER_ACCEPTED';
        const etaMinutes = provider?.eta_minutes ?? (dispatch.eta_minutes as number | undefined);
        const proofData = {
          product: match.productName,
          vendor: match.storeName,
          variables,
          property_id: property.id,
          property: property.name,
          issue_summary: text,
          approval_source: 'standing_policy',
          ...priceResult,
          ...trace,
          ...dispatch,
        };

        setLatestProof(proofData);
        const vendorName = vendorDisplayName(match);
        const eta = etaMinutes ?? 25;
        setDispatchStatus({
          variant: 'technician',
          providerName: vendorName,
          serviceLabel: match.productName,
          etaMinutes: eta,
          detail: slotDetailLine(quote),
        });
        const workOrder = addWorkOrder({
          propertyId: property.id,
          propertyName: property.name,
          summary: `${match.productName}: ${text}`,
          source: 'guest',
          state: currentState,
          amountAED: priceResult.price,
          currency: priceResult.currency,
          traceId: trace.trace_id,
          dispatchId,
          etaMinutes,
          providerName: vendorName,
          approvalSource: 'standing_policy',
          proof: proofData,
        });
        addIssue({
          propertyId: property.id,
          property: property.name,
          summary: `${text} — dispatched`,
          severity: 'high',
          source: 'guest',
          traceId: trace.trace_id,
          dispatchId,
          workOrderId: workOrder.id,
          amountAED: priceResult.price,
          currency: priceResult.currency,
          state: currentState,
          etaMinutes,
          proof: proofData,
        });

        addAgent(
          `${vendorName} is on the way. ETA ${eta} minutes. Your host has been notified. ✓`
        );
        return;
      }

      // Bookings (car rental, cleaning, experiences, other services): the signed
      // checkout mandate IS the authorization. No host approval is needed — the
      // booking is confirmed and pushed to HostOps as a handled work order.
      const selection =
        quote.selected ??
        (quote.match && quote.variables && quote.priceResult
          ? { product: quote.match, variables: quote.variables, priceResult: quote.priceResult }
          : null);

      if (selection) {
        const { product, variables, priceResult } = selection;

        const mandate = await mcp.createMandate(product._id, variables, {
          constraints: {
            pickup_slot: quote.pickupSlot,
            duration_days: quote.durationDays,
          },
        });
        if (!mandate) {
          addAgent("Something went wrong. Please try again in a moment.");
          return;
        }

        const mandateId = mandate.mandate_id as string | undefined;
        const auth = mandate.merchant_authorization as string | undefined;
        const proofData = {
          product: product.productName,
          vendor: product.storeName,
          category: product.productCategory,
          variables,
          budget_aed: quote.budgetAED,
          pickup_slot: quote.pickupSlot,
          duration_days: quote.durationDays,
          property_id: property.id,
          property: property.name,
          approval_source: 'guest_confirmed',
          approval_status: 'confirmed',
          signature_preview: auth ? auth.substring(0, 40) : '',
          ...priceResult,
          ...mandate,
        };

        setLatestProof(proofData);
        setDispatchStatus({
          variant: 'request_sent',
          serviceLabel: product.productName,
          detail: slotDetailLine(quote),
        });

        const bookingSummary = `${product.productName}${quote.pickupSlot ? ` · ${quote.pickupSlot}` : ''}`;

        // Push the confirmed booking to HostOps (marks the property handled
        // and surfaces the signed proof card).
        const workOrder = addWorkOrder({
          propertyId: property.id,
          propertyName: property.name,
          summary: `${session.guestName} booked ${bookingSummary}`,
          source: 'guest',
          state: 'CONFIRMED',
          amountAED: priceResult.price,
          currency: priceResult.currency,
          mandateId,
          providerName: product.storeName,
          approvalSource: 'explicit_user_confirmation',
          proof: proofData,
        });
        setPropertyState(property.id, 'handled');
        addIssue({
          propertyId: property.id,
          property: property.name,
          summary: `${session.guestName} booked ${bookingSummary} — AED ${priceResult.price.toFixed(2)}`,
          severity: 'low',
          source: 'guest',
          mandateId,
          workOrderId: workOrder.id,
          amountAED: priceResult.price,
          currency: priceResult.currency,
          state: 'handled',
          etaMinutes: 0,
          proof: proofData,
        });
        addAgent('Got it — all confirmed.');
      }
    },
    [mcp, addIssue, addPendingApproval, addWorkOrder, setLatestProof, setPropertyState, session, property]
  );

  // After a quote is built, booking-type flows ask for a time slot first;
  // everything else goes straight to the confirmation prompt.
  const proceedAfterQuote = useCallback((quote: PendingQuote) => {
    if (flowNeedsSlot(quote.flowType)) {
      setPendingFlow({ stage: 'slot', quote, slots: computeSlots() });
      setMessages((prev) => [...prev, { id: mkId(), role: 'agent', text: slotPrompt(quote) }]);
    } else {
      setPendingFlow({ stage: 'confirming', quote });
      setMessages((prev) => [...prev, { id: mkId(), role: 'agent', text: confirmationPrompt(quote) }]);
    }
  }, []);

  const selectSlot = useCallback((quote: PendingQuote, slot: SlotOption) => {
    const updated: PendingQuote = { ...quote, pickupSlot: slot.label };
    setMessages((prev) => [
      ...prev,
      { id: mkId(), role: 'user', text: `${slot.title} — ${slot.label}` },
      { id: mkId(), role: 'agent', text: confirmationPrompt(updated) },
    ]);
    setPendingFlow({ stage: 'confirming', quote: updated });
  }, []);

  const handleMessage = useCallback(
    async (text: string) => {
      setMessages((prev) => [...prev, { id: mkId(), role: 'user', text }]);

      if (pendingFlow?.stage === 'confirming') {
        if (isDecline(text)) {
          setPendingFlow(null);
          addAgent("No problem — let me know whenever you'd like to proceed.");
          return;
        }
        if (!isConfirmation(text)) {
          addAgent('Reply yes or go ahead to confirm, or no to cancel.');
          return;
        }

        setBusy(true);
        try {
          await executeQuote(pendingFlow.quote);
        } finally {
          setBusy(false);
          setPendingFlow(null);
        }
        return;
      }

      if (pendingFlow?.stage === 'bedrooms') {
        const bedrooms =
          extractBedrooms(text) ?? defaultBedroomsFromPropertyType(property.type);
        const fullContext = `${pendingFlow.fullContext}. ${bedrooms} bedrooms`
          .replace(/\.\s*\./g, '.')
          .trim();
        setBusy(true);
        try {
          const result = await buildQuote(fullContext);
          if ('error' in result) {
            addAgent(result.error);
            setPendingFlow(null);
            return;
          }

          proceedAfterQuote(result.quote);
        } finally {
          setBusy(false);
        }
        return;
      }

      if (pendingFlow?.stage === 'slot') {
        const lower = text.toLowerCase();
        const pick = /\b(earliest|now|asap|right away|today|soon|first)\b/.test(lower)
          ? pendingFlow.slots.find((s) => s.id === 'earliest')
          : /\b(later|tomorrow|schedule|scheduled|second)\b/.test(lower)
            ? pendingFlow.slots.find((s) => s.id === 'scheduled')
            : undefined;
        if (pick) {
          selectSlot(pendingFlow.quote, pick);
        } else {
          addAgent('Tap one of the time options above to continue.');
        }
        return;
      }

      if (pendingFlow?.stage === 'clarifying') {
        // For car rental: user often replies with just "3" (bare number of days).
        // Append "days" so extractDurationDays() recognises it.
        let replyText = text;
        if (pendingFlow.topic === 'car_rental' && /^\s*\d+\s*$/.test(text)) {
          replyText = `${text.trim()} days`;
        }
        const fullContext = `${pendingFlow.seedText}. ${replyText}`.replace(/\.\s*\./g, '.').trim();
        if (needsBedroomsQuestion(fullContext)) {
          setPendingFlow({ stage: 'bedrooms', fullContext });
          addAgent(BEDROOMS_QUESTION);
          return;
        }

        setBusy(true);
        try {
          const result = await buildQuote(fullContext);
          if ('error' in result) {
            addAgent(result.error);
            setPendingFlow(null);
            return;
          }

          proceedAfterQuote(result.quote);
        } finally {
          setBusy(false);
        }
        return;
      }

      const intent = classifyIntent(text);

      if (isStarterPhrase(text) || (intent && isVagueMessage(text, intent))) {
        const topic = detectTopic(text, intent);
        setPendingFlow({ stage: 'clarifying', topic, seedText: text });
        addAgent(CLARIFYING_QUESTIONS[topic]);
        return;
      }

      if (!intent) {
        addAgent(
          "I didn't catch that. Try AC repair, Car rental, or Cleaning, or describe what you need."
        );
        return;
      }

      setBusy(true);
      try {
        const fullContext = isSpecificAndConfirmed(text, intent)
          ? stripConfirmationPrefix(text) || text
          : text;

        if (needsBedroomsQuestion(fullContext)) {
          setPendingFlow({ stage: 'bedrooms', fullContext });
          addAgent(BEDROOMS_QUESTION);
          return;
        }

        const result = await buildQuote(fullContext);
        if ('error' in result) {
          addAgent(result.error);
          return;
        }

        // Booking flows always pass through slot selection, even when the user
        // pre-confirmed — they still need to pick a time.
        if (isSpecificAndConfirmed(text, intent) && !flowNeedsSlot(result.quote.flowType)) {
          await executeQuote(result.quote);
          return;
        }

        proceedAfterQuote(result.quote);
      } finally {
        setBusy(false);
      }
    },
    [pendingFlow, buildQuote, executeQuote, proceedAfterQuote, selectSlot, property.type]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4 pt-1">
        {/* Property hero */}
        <div className="relative h-[140px] w-full overflow-hidden rounded-2xl">
          <img
            src={session.propertyImage}
            alt={`${property.name}, ${property.location}`}
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/65 to-transparent" />
          <div className="absolute bottom-3 left-4 right-3 flex items-end justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[18px] font-semibold text-white">{property.name}</div>
              <div className="truncate text-[12px] text-white/85">{property.location}, Dubai</div>
            </div>
            <span
              className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white"
              style={{
                background: 'rgba(255,255,255,0.2)',
                backdropFilter: 'blur(10px)',
                WebkitBackdropFilter: 'blur(10px)',
                border: '1px solid rgba(255,255,255,0.3)',
              }}
            >
              On Stay · Day {session.currentDay} of {session.totalDays}
            </span>
          </div>
        </div>

        {messages.length > 0 && (
          <div className="space-y-3">
            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div
                    className="max-w-[85%] px-3.5 py-2 text-white"
                    style={{ background: '#3D3BF3', borderRadius: '18px 18px 4px 18px' }}
                  >
                    <p className="whitespace-pre-wrap text-[14px] leading-relaxed">{m.text}</p>
                    <p className="mt-0.5 text-right text-[9px]" style={{ color: 'rgba(255,255,255,0.6)' }}>
                      {msgTimes.get(m.id)} ✓✓
                    </p>
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex justify-start">
                  <div
                    className="max-w-[90%] bg-white px-3.5 py-2.5 shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
                    style={{ borderRadius: '18px 18px 18px 4px' }}
                  >
                    <div className="flex gap-2">
                      <span className="mt-0.5 shrink-0 text-[12px] leading-none text-[#3D3BF3]" aria-hidden>
                        ✦
                      </span>
                      <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[#1C1C1E]">
                        {m.text}
                      </p>
                    </div>
                    <p className="mt-1 pl-5 text-[9px] text-[#AEAEB2]">{msgTimes.get(m.id)}</p>
                  </div>
                </div>
              )
            )}
          </div>
        )}

        {pendingFlow?.stage === 'slot' && !busy && (
          <div className="space-y-2">
            {pendingFlow.slots.map((slot) => (
              <button
                key={slot.id}
                type="button"
                onClick={() => selectSlot(pendingFlow.quote, slot)}
                className="group flex w-full items-center gap-3 rounded-[20px] border border-[#E0E0E0] bg-white px-4 py-2.5 text-left transition active:border-[#5B5BD6] active:bg-[#5B5BD6]/8 hover:border-[#5B5BD6]/60"
              >
                <span className="text-[18px] leading-none" aria-hidden>
                  {slot.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-[#1C1C1E]">{slot.title}</span>
                  <span className="block text-[12px] text-[#8E8E93]">{slot.label}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {busy && (
          <div className="flex items-center justify-center gap-1.5 py-1" aria-label="Working">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="z-dot inline-block h-2 w-2 rounded-full bg-[#C7C7CC]"
                style={{ animationDelay: `${i * 0.16}s` }}
              />
            ))}
          </div>
        )}

        {dispatchStatus && (
          <GuestDispatchCard
            variant={dispatchStatus.variant}
            providerName={dispatchStatus.providerName}
            etaMinutes={dispatchStatus.etaMinutes}
            serviceLabel={dispatchStatus.serviceLabel}
            detail={dispatchStatus.detail}
          />
        )}

        {!dispatchStatus && messages.length === 0 && !busy && (
          <p className="px-6 pt-6 text-center text-[14px] leading-relaxed text-[#AEAEB2]">
            Ask anything about your stay. Zolofy will confirm with you before taking action.
          </p>
        )}
      </div>

      <SiriInput onSend={handleMessage} busy={busy} suggestions={SUGGESTION_PILLS} />
    </div>
  );
}
