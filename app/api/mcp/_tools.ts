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
      imageUrl: p.imageUrl,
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
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
