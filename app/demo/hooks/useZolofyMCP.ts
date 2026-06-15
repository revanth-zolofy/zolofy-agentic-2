'use client';

export type GroupedCatalog = Record<string, DemoProduct[]>;

export type DemoProduct = {
  _id: string;
  productName: string;
  storeName: string;
  storeLocation: string;
  productCategory: string;
  subCategory: string | null;
  unit: string;
  baseRate: number;
  currency: string;
  formula: string;
  variables: Array<{
    name: string;
    label?: string;
    role: string;
    min: number;
    max: number;
    hint: string;
  }>;
  constants?: Record<string, number> | null;
  imageUrl: string;
  demo_enabled?: boolean;
};

export type ResolvePriceResult = {
  price: number;
  currency: string;
  formula_used: string;
};

export type MandateResult = Record<string, unknown>;

export type CreateTraceArgs = {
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

export type CreateTraceResult = {
  trace_id: string;
  provider: string;
  vertical: string;
  user_intent: string;
  constraints: Record<string, unknown>;
  selected_items: unknown[];
  cart_total: number;
  currency: string;
  tool_plan: unknown[];
  requires_user_confirmation: boolean;
  expires_at: string;
  trace_sha256: string;
  merchant_authorization: string;
  status: 'ready_for_user_confirmation';
};

export type DispatchWorkOrderArgs = {
  mandate_id: string;
  property_id: string;
  approval_source: 'explicit_user_confirmation' | 'standing_policy';
  provider_channel: string;
  issue_summary: string;
  scheduled_window: string;
};

export type DispatchResult = Record<string, unknown>;

async function mcpCall<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
  const body = (await res.json()) as {
    result?: {
      structuredContent?: T;
      isError?: boolean;
      content?: Array<{ text: string }>;
    };
    error?: { message: string };
  };
  if (body.error) throw new Error(body.error.message);
  const result = body.result;
  if (!result) throw new Error('Empty MCP result');
  if (result.isError) {
    const text = result.content?.[0]?.text ?? 'MCP tool error';
    throw new Error(text);
  }
  return result.structuredContent as T;
}

async function retryOnce<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    return await fn();
  }
}

export type ZolofyMCP = {
  listProducts: () => Promise<GroupedCatalog | null>;
  resolvePrice: (
    productId: string,
    variables: Record<string, number>
  ) => Promise<ResolvePriceResult | null>;
  createMandate: (
    productId: string,
    variables: Record<string, number>,
    extra?: Record<string, unknown>
  ) => Promise<MandateResult | null>;
  createTrace: (args: CreateTraceArgs) => Promise<CreateTraceResult | null>;
  dispatchWorkOrder: (args: DispatchWorkOrderArgs) => Promise<DispatchResult | null>;
};

export function useZolofyMCP(): ZolofyMCP {
  return {
    listProducts: async () => {
      try {
        const res = await retryOnce(() => fetch('/api/demo/products'));
        if (!res.ok) return null;
        const data = (await res.json()) as { grouped: GroupedCatalog };
        return data.grouped ?? null;
      } catch {
        return null;
      }
    },

    resolvePrice: async (productId, variables) => {
      try {
        return await retryOnce(() =>
          mcpCall<ResolvePriceResult>('resolve_price', {
            productId,
            variables,
          })
        );
      } catch {
        return null;
      }
    },

    createMandate: async (productId, variables, extra?) => {
      try {
        return await retryOnce(() =>
          mcpCall<MandateResult>('create_checkout_mandate', {
            productId,
            variables,
            ...(extra ?? {}),
          })
        );
      } catch {
        return null;
      }
    },

    createTrace: async (args) => {
      try {
        return await retryOnce(() =>
          mcpCall<CreateTraceResult>(
            'create_commerce_trace',
            args as unknown as Record<string, unknown>
          )
        );
      } catch {
        return null;
      }
    },

    dispatchWorkOrder: async (args) => {
      try {
        return await retryOnce(() =>
          mcpCall<DispatchResult>(
            'dispatch_work_order',
            args as unknown as Record<string, unknown>
          )
        );
      } catch {
        return null;
      }
    },
  };
}
