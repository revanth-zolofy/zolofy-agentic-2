// Shared MCP tool definitions and implementations.
// Imported by app/api/mcp/route.ts (JSON-RPC) and app/api/mcp/tools/route.ts (discovery).
// Filenames prefixed with `_` are not treated as routes by Next.js App Router.

import { ConvexHttpClient } from 'convex/browser';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Parser } from 'expr-eval';
import { signMerchantMandateJwt } from '../mandate/merchantSigning';

// ─────────────────────────────────────────────────────────────────────────────
// Tool catalog (advertised via tools/list and GET /api/mcp/tools)
// ─────────────────────────────────────────────────────────────────────────────

export const TOOLS = [
  {
    name: 'list_products',
    description: 'List available products by location and category',
    inputSchema: {
      type: 'object',
      properties: {
        location: {
          type: 'string',
          description:
            'Optional substring of storeLocation (case-insensitive). e.g. "Mauritius", "Bangalore".',
        },
        category: {
          type: 'string',
          description:
            'Optional substring of productCategory or subCategory (case-insensitive). e.g. "rental", "stay".',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'resolve_price',
    description:
      'Evaluate CPQ formula deterministically. LLM never touches the math.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: {
          type: 'string',
          description: 'Convex merchantProducts ID',
        },
        variables: {
          type: 'object',
          description:
            'Variable values consumed by the product CPQ formula. Keys must match product.variables[].name.',
          additionalProperties: { type: 'number' },
        },
      },
      required: ['productId', 'variables'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_checkout_mandate',
    description:
      'Mint a signed AP2 mandate with 15-minute TTL. Cryptographically verified.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: {
          type: 'string',
          description: 'Convex merchantProducts ID',
        },
        variables: {
          type: 'object',
          description: 'Variable values feeding into the CPQ formula',
          additionalProperties: { type: 'number' },
        },
      },
      required: ['productId', 'variables'],
      additionalProperties: false,
    },
  },
  {
    name: 'validate_mandate',
    description: 'Check if a mandate is still within its validity window',
    inputSchema: {
      type: 'object',
      properties: {
        mandate_id: {
          type: 'string',
          description:
            'AP2 mandate ID (e.g. "cart_eph_<skuId>") returned by create_checkout_mandate.',
        },
      },
      required: ['mandate_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_commerce_trace',
    description:
      'Sign a commerce trace from an upstream provider (e.g. a Swiggy Instamart cart prepared by another MCP) with RS256, creating a verifiable approval boundary before user confirmation. Zolofy does not execute checkout, hold funds, or store provider credentials.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: {
          type: 'string',
          description:
            'Identifier of the upstream commerce provider whose cart this trace represents (e.g. "swiggy-instamart"). Does not imply partnership.',
        },
        vertical: {
          type: 'string',
          description: 'Commerce vertical, e.g. "grocery", "food", "rental".',
        },
        user_intent: {
          type: 'string',
          description:
            'Verbatim or paraphrased natural-language buyer intent that produced the cart.',
        },
        constraints: {
          type: 'object',
          description:
            'Free-form constraints captured from the user (delivery window, max total, dietary, etc.).',
          additionalProperties: true,
        },
        selected_items: {
          type: 'array',
          description:
            'Items currently in the cart, as resolved by the provider MCP. Zolofy does not validate or recompute prices.',
          items: { type: 'object', additionalProperties: true },
        },
        cart_total: {
          type: 'number',
          description:
            'Cart total in major units (e.g. 250.50). Bound into the signed trace as amount_minor.',
        },
        currency: {
          type: 'string',
          description: 'ISO 4217 currency code, e.g. "INR", "USD".',
        },
        tool_plan: {
          type: 'array',
          description:
            'Ordered list of upstream MCP tool calls the agent used to build the cart. Recorded for auditability.',
          items: { type: 'object', additionalProperties: true },
        },
        requires_user_confirmation: {
          type: 'boolean',
          description:
            'Whether the agent must explicitly ask the user to approve this trace before any provider checkout call.',
        },
        expires_at: {
          type: 'string',
          description:
            'Optional ISO-8601 expiry. Defaults to now + 900 seconds.',
        },
      },
      required: [
        'provider',
        'vertical',
        'user_intent',
        'constraints',
        'selected_items',
        'cart_total',
        'currency',
        'tool_plan',
        'requires_user_confirmation',
      ],
      additionalProperties: false,
    },
  },
  {
    name: 'dispatch_work_order',
    description: 'Dispatch a signed mandate as a work order to a property maintenance provider.',
    inputSchema: {
      type: 'object',
      properties: {
        mandate_id: { type: 'string', description: 'Signed mandate ID or trace ID' },
        property_id: { type: 'string', description: 'Property identifier' },
        approval_source: {
          type: 'string',
          description: '"standing_policy" or "explicit_user_confirmation"',
        },
        provider_channel: { type: 'string', description: 'Provider routing channel' },
        issue_summary: { type: 'string', description: 'Summary of the issue or service requested' },
        scheduled_window: { type: 'string', description: 'Requested scheduling window' },
      },
      required: [
        'mandate_id',
        'property_id',
        'approval_source',
        'provider_channel',
        'issue_summary',
        'scheduled_window',
      ],
      additionalProperties: false,
    },
  },
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// CORS headers shared by all MCP responses
// ─────────────────────────────────────────────────────────────────────────────

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, MCP-Protocol-Version, MCP-Session-Id',
  'Access-Control-Expose-Headers': 'MCP-Session-Id',
  'Access-Control-Max-Age': '86400',
};

// ─────────────────────────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────────────────────────

function getConvexClient(): ConvexHttpClient {
  const convexUrl =
    process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL;
  if (!convexUrl) {
    throw new Error('NEXT_PUBLIC_CONVEX_URL is not configured');
  }
  return new ConvexHttpClient(convexUrl);
}

function evaluateFormula(
  formula: string,
  scope: Record<string, number>
): number {
  const parser = new Parser();
  const expr = parser.parse(formula);
  const required = expr.variables();
  const missing = required.filter((name) => !(name in scope));
  if (missing.length > 0) {
    throw new Error(
      `Missing variables for formula "${formula}": ${missing.join(', ')}`
    );
  }
  const result = expr.evaluate(scope);
  if (typeof result !== 'number' || !Number.isFinite(result)) {
    throw new Error(
      `Formula "${formula}" did not produce a finite number (got ${result})`
    );
  }
  return result;
}

function validateVariableBounds(
  variables: Record<string, number>,
  config: { name: string; min: number; max: number }[]
): void {
  for (const row of config) {
    const value = variables[row.name];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Variable "${row.name}" must be a finite number`);
    }
    if (value < row.min || value > row.max) {
      throw new Error(
        `Variable "${row.name}" must be between ${row.min} and ${row.max}`
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool 1: list_products
// ─────────────────────────────────────────────────────────────────────────────

export type ListProductsArgs = { location?: string; category?: string };

export async function listProductsImpl(args: ListProductsArgs) {
  const client = getConvexClient();
  const all = await client.query(api.merchantProducts.getAll, {});
  const loc = args.location?.trim().toLowerCase();
  const cat = args.category?.trim().toLowerCase();

  return all
    .filter((p) => {
      const okLoc = !loc || p.storeLocation.toLowerCase().includes(loc);
      const okCat =
        !cat ||
        p.productCategory.toLowerCase().includes(cat) ||
        (p.subCategory ?? '').toLowerCase().includes(cat);
      return okLoc && okCat;
    })
    .map((p) => ({
      id: p._id,
      productName: p.productName,
      storeName: p.storeName,
      storeLocation: p.storeLocation,
      productCategory: p.productCategory,
      subCategory: p.subCategory ?? null,
      unit: p.unit,
      baseRate: p.baseRate,
      currency: p.currency,
      formula: p.formula,
      variables: p.variables,
      constants: (p.constants as Record<string, number> | null) ?? null,
      imageUrl: p.imageUrl,
      demo_enabled: p.demo_enabled ?? false,
    }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool 2: resolve_price
// ─────────────────────────────────────────────────────────────────────────────

export type ResolvePriceArgs = {
  productId: string;
  variables: Record<string, number>;
};

export type ResolvePriceResult = {
  price: number;
  currency: string;
  formula_used: string;
};

export async function resolvePriceImpl(
  args: ResolvePriceArgs
): Promise<ResolvePriceResult> {
  if (!args.productId || typeof args.productId !== 'string') {
    throw new Error('productId is required');
  }
  if (!args.variables || typeof args.variables !== 'object') {
    throw new Error('variables is required');
  }

  const client = getConvexClient();
  const product = await client.query(api.merchantProducts.getById, {
    id: args.productId as Id<'merchantProducts'>,
  });
  if (!product) {
    throw new Error(`Product ${args.productId} not found`);
  }
  validateVariableBounds(args.variables, product.variables);

  const constants = (product.constants ?? {}) as Record<string, number>;
  const scope: Record<string, number> = {
    ...constants,
    ...args.variables,
    baseRate: product.baseRate,
  };
  const price = evaluateFormula(product.formula, scope);

  return {
    price,
    currency: product.currency,
    formula_used: product.formula,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool 3: create_checkout_mandate
// ─────────────────────────────────────────────────────────────────────────────

export type CreateCheckoutMandateArgs = {
  productId: string;
  variables: Record<string, number>;
};

export async function createCheckoutMandateImpl(
  args: CreateCheckoutMandateArgs
) {
  if (!args.productId || typeof args.productId !== 'string') {
    throw new Error('productId is required');
  }
  if (!args.variables || typeof args.variables !== 'object') {
    throw new Error('variables is required');
  }

  const client = getConvexClient();
  const product = await client.query(api.merchantProducts.getById, {
    id: args.productId as Id<'merchantProducts'>,
  });
  if (!product) {
    throw new Error(`Product ${args.productId} not found`);
  }
  validateVariableBounds(args.variables, product.variables);

  const constants = (product.constants ?? {}) as Record<string, number>;
  const scope: Record<string, number> = {
    ...constants,
    ...args.variables,
    baseRate: product.baseRate,
  };
  const price = evaluateFormula(product.formula, scope);

  const now = Date.now();
  const ttlSeconds = 900;
  const expiresAt = now + ttlSeconds * 1000;

  const skuId = await client.mutation(api.ucp.createEphemeralSku, {
    productId: args.productId as Id<'merchantProducts'>,
    variables: args.variables,
    price,
    status: 'active',
    createdAt: now,
    expiresAt,
  });

  const mandateId = `cart_eph_${skuId}`;
  const amountMinor = Math.round(price * 100);

  const ap2Mandate = {
    ap2_version: '2026-04-08',
    mandate_type: 'cart',
    mandate_id: mandateId,
    merchant: {
      name: product.storeName,
      location: product.storeLocation,
    },
    line_items: [
      {
        name: product.productName,
        unit: product.unit,
        quantity: 1,
        pricing_model: 'cpq_formula' as const,
        catalog_base_rate_minor: Math.round(product.baseRate * 100),
        cpq_line_total_minor: amountMinor,
        storeName: product.storeName,
      },
    ],
    total: {
      currency: product.currency,
      cpq_total_minor: amountMinor,
      signed_cpq_total_minor: amountMinor,
    },
    validity_window: {
      ttl_seconds: ttlSeconds,
      expires_at: new Date(expiresAt).toISOString(),
    },
  };

  const encoder = new TextEncoder();
  const digestBuffer = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(JSON.stringify(ap2Mandate))
  );
  const digestHex = Array.from(new Uint8Array(digestBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const merchant_authorization = await signMerchantMandateJwt({
    context: 'mcp:create_checkout_mandate',
    mandateId,
    digestHex,
    amountMinor,
    currency: product.currency,
    issuedAtSec: Math.floor(now / 1000),
    expiresAtSec: Math.floor(expiresAt / 1000),
  });

  return { ...ap2Mandate, merchant_authorization };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool 4: validate_mandate
// ─────────────────────────────────────────────────────────────────────────────

export type ValidateMandateArgs = { mandate_id: string };

export type ValidateMandateResult = {
  valid: boolean;
  expires_at: string;
  amount: number;
  currency: string;
};

export async function validateMandateImpl(
  args: ValidateMandateArgs
): Promise<ValidateMandateResult> {
  if (!args.mandate_id || typeof args.mandate_id !== 'string') {
    throw new Error('mandate_id is required');
  }

  const fallback: ValidateMandateResult = {
    valid: false,
    expires_at: new Date(0).toISOString(),
    amount: 0,
    currency: '',
  };

  const PREFIX = 'cart_eph_';
  if (!args.mandate_id.startsWith(PREFIX)) {
    return fallback;
  }
  const skuId = args.mandate_id.slice(PREFIX.length);
  if (!skuId) return fallback;

  const client = getConvexClient();
  try {
    const sku = await client.query(api.ucp.getEphemeralSku, {
      id: skuId as Id<'ephemeral_skus'>,
    });
    if (!sku) return fallback;

    const product = await client.query(api.merchantProducts.getById, {
      id: sku.productId,
    });
    const currency = product?.currency ?? '';
    const valid = sku.expiresAt > Date.now() && sku.status === 'active';

    return {
      valid,
      expires_at: new Date(sku.expiresAt).toISOString(),
      amount: sku.price,
      currency,
    };
  } catch {
    return fallback;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool 5: create_commerce_trace
//
// Signs an external-provider commerce trace (e.g. a Swiggy Instamart cart
// prepared by another MCP) without touching the provider catalog. Zolofy does
// not validate prices, call checkout, store credentials, or claim partnership
// with any provider — it only binds the agent-supplied trace body to an RS256
// signature with a short validity window so the user can approve a verifiable
// object instead of an opaque cart.
// ─────────────────────────────────────────────────────────────────────────────

export type CreateCommerceTraceArgs = {
  provider: string;
  vertical: string;
  user_intent: string;
  constraints: Record<string, unknown>;
  selected_items: unknown[];
  cart_total: number;
  currency: string;
  tool_plan: unknown[];
  requires_user_confirmation: boolean;
  expires_at?: string;
};

export async function createCommerceTraceImpl(args: CreateCommerceTraceArgs) {
  const requiredStrings = ['provider', 'vertical', 'user_intent', 'currency'] as const;
  for (const k of requiredStrings) {
    const v = args[k];
    if (typeof v !== 'string' || !v.trim()) {
      throw new Error(`${k} is required and must be a non-empty string`);
    }
  }
  if (
    typeof args.cart_total !== 'number' ||
    !Number.isFinite(args.cart_total) ||
    args.cart_total < 0
  ) {
    throw new Error(
      'cart_total is required and must be a non-negative finite number'
    );
  }
  if (typeof args.requires_user_confirmation !== 'boolean') {
    throw new Error('requires_user_confirmation is required and must be a boolean');
  }
  if (
    args.constraints === null ||
    typeof args.constraints !== 'object' ||
    Array.isArray(args.constraints)
  ) {
    throw new Error('constraints is required and must be an object');
  }
  if (!Array.isArray(args.selected_items)) {
    throw new Error('selected_items is required and must be an array');
  }
  if (!Array.isArray(args.tool_plan)) {
    throw new Error('tool_plan is required and must be an array');
  }

  const now = Date.now();
  const defaultTtlSeconds = 900;
  const expiresAtDate = args.expires_at
    ? new Date(args.expires_at)
    : new Date(now + defaultTtlSeconds * 1000);
  if (Number.isNaN(expiresAtDate.getTime())) {
    throw new Error('expires_at must be a valid ISO-8601 timestamp');
  }
  const expiresAtMs = expiresAtDate.getTime();
  const expiresAtIso = expiresAtDate.toISOString();

  const providerSlug = args.provider
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const traceUuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  const traceId = `trace_${providerSlug || 'provider'}_${traceUuid}`;

  const amountMinor = Math.round(args.cart_total * 100);

  const traceBody = {
    trace_id: traceId,
    provider: args.provider,
    vertical: args.vertical,
    user_intent: args.user_intent,
    constraints: args.constraints,
    selected_items: args.selected_items,
    cart_total: args.cart_total,
    currency: args.currency,
    tool_plan: args.tool_plan,
    requires_user_confirmation: args.requires_user_confirmation,
    expires_at: expiresAtIso,
  };

  const encoder = new TextEncoder();
  const digestBuffer = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(JSON.stringify(traceBody))
  );
  const traceSha256 = Array.from(new Uint8Array(digestBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const merchant_authorization = await signMerchantMandateJwt({
    context: 'mcp:create_commerce_trace',
    mandateId: traceId,
    digestHex: traceSha256,
    amountMinor,
    currency: args.currency,
    issuedAtSec: Math.floor(now / 1000),
    expiresAtSec: Math.floor(expiresAtMs / 1000),
  });

  return {
    ...traceBody,
    trace_sha256: traceSha256,
    merchant_authorization,
    status: 'ready_for_user_confirmation' as const,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool 6: dispatch_work_order
// ─────────────────────────────────────────────────────────────────────────────

export type DispatchWorkOrderArgs = {
  mandate_id: string;
  property_id: string;
  approval_source: string;
  provider_channel: string;
  issue_summary: string;
  scheduled_window: string;
};

export async function dispatchWorkOrderImpl(args: DispatchWorkOrderArgs) {
  const shortId = Math.random().toString(36).slice(2, 10).toUpperCase();
  return {
    dispatch_id: `disp_${shortId}`,
    mandate_id: args.mandate_id,
    property_id: args.property_id,
    issue_summary: args.issue_summary,
    approval_source: args.approval_source,
    scheduled_window: args.scheduled_window,
    current_state: 'PROVIDER_ACCEPTED',
    provider: {
      name: 'Dubai Home Services',
      eta_minutes: 25,
    },
    dispatched_at: new Date().toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool dispatcher
// ─────────────────────────────────────────────────────────────────────────────

export async function callTool(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  switch (name) {
    case 'list_products':
      return listProductsImpl(args as ListProductsArgs);
    case 'resolve_price':
      return resolvePriceImpl(args as ResolvePriceArgs);
    case 'create_checkout_mandate':
      return createCheckoutMandateImpl(args as CreateCheckoutMandateArgs);
    case 'validate_mandate':
      return validateMandateImpl(args as ValidateMandateArgs);
    case 'create_commerce_trace':
      return createCommerceTraceImpl(args as CreateCommerceTraceArgs);
    case 'dispatch_work_order':
      return dispatchWorkOrderImpl(args as DispatchWorkOrderArgs);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
