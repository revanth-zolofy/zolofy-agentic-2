import { NextResponse } from 'next/server';
import { listProductsImpl } from '../../mcp/_tools';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const raw = await listProductsImpl({});

    console.log('[demo/products] Total products from Convex:', raw.length);
    if (raw.length > 0) {
      const sample = raw[0] as typeof raw[0] & { id: string; constants?: unknown; demo_enabled?: boolean };
      console.log('[demo/products] Sample product:', JSON.stringify({
        _id: sample.id,
        productName: sample.productName,
        productCategory: sample.productCategory,
        subCategory: sample.subCategory,
        storeName: sample.storeName,
        storeLocation: sample.storeLocation,
        unit: sample.unit,
        formula: sample.formula,
        constants: sample.constants,
        demo_enabled: sample.demo_enabled,
      }, null, 2));
    }

    // Remap id → _id (Convex returns _id mapped to 'id' by listProductsImpl)
    const mapped = raw.map((p) => {
      const typed = p as typeof p & { id: string; constants?: Record<string, number> | null; demo_enabled?: boolean };
      return {
        _id: typed.id,
        productName: typed.productName,
        storeName: typed.storeName,
        storeLocation: typed.storeLocation,
        productCategory: typed.productCategory,
        subCategory: typed.subCategory ?? null,
        unit: typed.unit,
        baseRate: typed.baseRate,
        currency: typed.currency,
        formula: typed.formula,
        variables: typed.variables,
        constants: typed.constants ?? null,
        imageUrl: typed.imageUrl,
        demo_enabled: typed.demo_enabled ?? false,
      };
    });

    // Only surface products the merchant has explicitly toggled into the demo.
    const all = mapped.filter((p) => p.demo_enabled === true);

    type MappedProduct = (typeof all)[number];

    const grouped = all.reduce<Record<string, MappedProduct[]>>((acc, p) => {
      const key = p.productCategory || 'Other';
      (acc[key] ??= []).push(p);
      return acc;
    }, {});

    console.log(
      `[demo/products] ${all.length} demo-enabled of ${mapped.length} total. Categories:`,
      Object.keys(grouped)
    );

    // `products` mirrors `all` for callers that expect a flat list.
    return NextResponse.json({ grouped, all, products: all, total: all.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[demo/products] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
