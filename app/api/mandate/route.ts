import { NextRequest, NextResponse } from 'next/server';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Parser } from 'expr-eval';
import { signMerchantMandateJwt } from './merchantSigning';

export const runtime = 'nodejs';

function isRs256Jwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[0].replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const header = JSON.parse(Buffer.from(b64 + pad, 'base64').toString('utf8')) as {
      alg?: string;
    };
    return header.alg === 'RS256';
  } catch {
    return false;
  }
}

function attachCpqDiagnosticsIfRequested(
  request: NextRequest,
  responsePayload: Record<string, unknown>,
  digestHex: string,
  merchantAuthorization: string
): void {
  if (request.headers.get('x-zolofy-cpq-diagnostics')?.trim() !== '1') return;
  const rs256Signed =
    merchantAuthorization !== 'demo-unsigned-mandate' &&
    isRs256Jwt(merchantAuthorization);
  responsePayload._cpq_server_trace = {
    mandate_sha256: digestHex,
    rs256_signed: rs256Signed,
  };
}

function evaluateFormula(formula: string, scope: Record<string, number>): number {
  const parser = new Parser();
  const expr = parser.parse(formula);
  const required = expr.variables();
  const missing = required.filter((name) => !(name in scope));
  if (missing.length > 0) {
    throw new Error(`Missing variables for formula "${formula}": ${missing.join(', ')}`);
  }
  const result = expr.evaluate(scope);
  if (typeof result !== 'number' || !Number.isFinite(result)) {
    throw new Error(`Formula "${formula}" did not produce a finite number (got ${result})`);
  }
  return result;
}

function validateVariableBounds(
  variables: Record<string, number>,
  config: { name: string; min: number; max: number }[]
): string | null {
  for (const row of config) {
    const value = variables[row.name];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `Variable "${row.name}" must be a finite number`;
    }
    if (value < row.min || value > row.max) {
      return `Variable "${row.name}" must be between ${row.min} and ${row.max}`;
    }
  }
  return null;
}

export async function POST(request: NextRequest) {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL;
  if (!convexUrl) {
    return NextResponse.json(
      { error: 'NEXT_PUBLIC_CONVEX_URL is not configured' },
      { status: 500 }
    );
  }

  const body = await request.json();
  const userIdentity = body.user_identity as
    | { name: string; email: string; provider: string }
    | undefined;

  const itemsBody = body.items as
    | Array<{
        productId: string;
        variables: Record<string, number>;
        productName?: string;
      }>
    | undefined;

  // ── MULTI-ITEM / CART / BUNDLE PATH ──
  if (Array.isArray(itemsBody) && itemsBody.length > 0) {
    const bundleName =
      typeof body.bundleName === 'string' && body.bundleName.trim()
        ? body.bundleName.trim()
        : `MULTI_VENDOR_${Date.now()}`;
    const bundleLabel =
      typeof body.bundleLabel === 'string' && body.bundleLabel.trim()
        ? body.bundleLabel.trim()
        : 'Multi-vendor checkout';
    const items = itemsBody;

    try {
      const client = new ConvexHttpClient(convexUrl);
      const now = Date.now();
      const ttlSeconds = 900;
      const expiresAt = now + ttlSeconds * 1000;
      const issuedAtSec = Math.floor(now / 1000);
      const expiresAtSec = Math.floor(expiresAt / 1000);

      const lineItems: {
        name: string;
        unit: string;
        quantity: number;
        pricing_model: 'cpq_formula';
        catalog_base_rate_minor: number;
        cpq_line_total_minor: number;
        productId: string;
        storeName: string;
      }[] = [];
      let totalAmountMinor = 0;
      let currency = '';
      const merchants: { name: string; location: string }[] = [];

      for (const item of items) {
        if (!item.productId || !item.variables) {
          return NextResponse.json(
            { error: 'each item requires productId and variables' },
            { status: 400 }
          );
        }
        const product = await client.query(api.merchantProducts.getById, {
          id: item.productId as Id<'merchantProducts'>,
        });
        if (!product) {
          return NextResponse.json({ error: `Product ${item.productId} not found` }, { status: 404 });
        }
        const boundsError = validateVariableBounds(item.variables, product.variables);
        if (boundsError) {
          return NextResponse.json({ error: boundsError }, { status: 400 });
        }
        if (!currency) {
          currency = product.currency;
        } else if (product.currency !== currency) {
          return NextResponse.json(
            { error: 'All items in one checkout must use the same currency' },
            { status: 400 }
          );
        }
        const constants = (product.constants ?? {}) as Record<string, number>;
        const scope: Record<string, number> = {
          ...constants,
          ...item.variables,
          baseRate: product.baseRate,
        };
        const price = evaluateFormula(product.formula, scope);
        const amountMinor = Math.round(price * 100);

        await client.mutation(api.ucp.createEphemeralSku, {
          productId: item.productId as Id<'merchantProducts'>,
          variables: item.variables,
          price,
          status: 'active',
          createdAt: now,
          expiresAt,
        });

        lineItems.push({
          name: product.productName,
          unit: product.unit,
          quantity: 1,
          pricing_model: 'cpq_formula',
          catalog_base_rate_minor: Math.round(product.baseRate * 100),
          cpq_line_total_minor: amountMinor,
          productId: item.productId,
          storeName: product.storeName,
        });
        totalAmountMinor += amountMinor;
        merchants.push({ name: product.storeName, location: product.storeLocation });
      }

      const bundleId = `${now}_${Math.random().toString(36).slice(2, 10)}`;
      const mandateId = `cart_bundle_${bundleId}`;

      const ap2Mandate = {
        ap2_version: '2026-04-08',
        mandate_type: 'cart',
        mandate_id: mandateId,
        bundle: true,
        bundle_name: bundleName,
        bundle_label: bundleLabel ?? bundleName,
        merchants,
        merchant: merchants[0] ?? { name: '', location: '' },
        line_items: lineItems,
        total: {
          currency,
          cpq_total_minor: totalAmountMinor,
          signed_cpq_total_minor: totalAmountMinor,
        },
        validity_window: {
          ttl_seconds: ttlSeconds,
          expires_at: new Date(expiresAt).toISOString(),
        },
        ...(userIdentity && (userIdentity.email || userIdentity.name)
          ? {
              identity: {
                name: userIdentity.name,
                email: userIdentity.email,
                provider: userIdentity.provider || 'self-declared',
              },
            }
          : {}),
      };

      const encoder = new TextEncoder();
      const digestBuffer = await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(JSON.stringify(ap2Mandate))
      );
      const digestHex = Array.from(new Uint8Array(digestBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      let merchant_authorization: string;
      try {
        merchant_authorization = await signMerchantMandateJwt({
          context: 'mandate:bundle',
          mandateId,
          digestHex,
          amountMinor: totalAmountMinor,
          currency,
          issuedAtSec,
          expiresAtSec,
        });
      } catch (signErr) {
        const msg = signErr instanceof Error ? signErr.message : String(signErr);
        console.error('[mandate:bundle] signing required but failed:', msg);
        return NextResponse.json({ error: msg }, { status: 500 });
      }

      const bundleBody: Record<string, unknown> = {
        ...ap2Mandate,
        merchant_authorization,
      };
      attachCpqDiagnosticsIfRequested(request, bundleBody, digestHex, merchant_authorization);
      return NextResponse.json(bundleBody);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[mandate:bundle] error:', message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  // ── SINGLE PRODUCT PATH ──
  const productId = body.productId as string;
  const variables = body.variables as Record<string, number> | undefined;

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ error: 'productId is required' }, { status: 400 });
  }
  if (!variables || typeof variables !== 'object') {
    return NextResponse.json({ error: 'variables is required' }, { status: 400 });
  }

  try {
    const client = new ConvexHttpClient(convexUrl);

    const product = await client.query(api.merchantProducts.getById, {
      id: productId as Id<'merchantProducts'>,
    });
    if (!product) {
      return NextResponse.json({ error: `Product ${productId} not found` }, { status: 404 });
    }
    const boundsError = validateVariableBounds(variables, product.variables);
    if (boundsError) {
      return NextResponse.json({ error: boundsError }, { status: 400 });
    }

    const constants = (product.constants ?? {}) as Record<string, number>;
    const scope: Record<string, number> = {
      ...constants,
      ...variables,
      baseRate: product.baseRate,
    };
    const price = evaluateFormula(product.formula, scope);

    const now = Date.now();
    const ttlSeconds = 900;
    const expiresAt = now + ttlSeconds * 1000;
    const issuedAtSec = Math.floor(now / 1000);
    const expiresAtSec = Math.floor(expiresAt / 1000);

    const skuId = await client.mutation(api.ucp.createEphemeralSku, {
      productId: productId as Id<'merchantProducts'>,
      variables,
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
      ...(userIdentity && (userIdentity.email || userIdentity.name)
        ? {
            identity: {
              name: userIdentity.name,
              email: userIdentity.email,
              provider: userIdentity.provider || 'self-declared',
            },
          }
        : {}),
    };

    const encoder = new TextEncoder();
    const digestBuffer = await crypto.subtle.digest(
      'SHA-256',
      encoder.encode(JSON.stringify(ap2Mandate))
    );
    const digestHex = Array.from(new Uint8Array(digestBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    let merchant_authorization: string;
    try {
      merchant_authorization = await signMerchantMandateJwt({
        context: 'mandate:single',
        mandateId,
        digestHex,
        amountMinor,
        currency: product.currency,
        issuedAtSec,
        expiresAtSec,
      });
    } catch (signErr) {
      const msg = signErr instanceof Error ? signErr.message : String(signErr);
      console.error('[mandate:single] signing required but failed:', msg);
      return NextResponse.json({ error: msg }, { status: 500 });
    }

    const singleBody: Record<string, unknown> = {
      ...ap2Mandate,
      merchant_authorization,
    };
    attachCpqDiagnosticsIfRequested(request, singleBody, digestHex, merchant_authorization);
    return NextResponse.json(singleBody);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[mandate] error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
