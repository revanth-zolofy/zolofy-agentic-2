/**
 * commerce-trace-proof.ts
 *
 * Local proof that the Zolofy MCP can sign an external-provider commerce trace
 * without calling the provider. Builds a Swiggy Instamart-style cart in code
 * (no Swiggy network call, no Swiggy credentials), POSTs it to the local
 * Zolofy MCP as a `create_commerce_trace` tool call, and prints the signed
 * trace.
 *
 * Run:
 *   npm run dev               # in another shell
 *   npm run proof:trace       # this script
 *   ZOLOFY_MCP_URL=... npm run proof:trace
 */

export {}; // ensure this file is treated as an ES module, not a global script

const ENDPOINT = process.env.ZOLOFY_MCP_URL ?? 'http://localhost:3000/api/mcp';

type JsonRpcResponse<T = unknown> = {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string };
};

type ToolCallResult<T> = {
  content: { type: string; text: string }[];
  structuredContent?: T;
  isError?: boolean;
};

type CommerceTrace = {
  trace_id: string;
  provider: string;
  vertical: string;
  user_intent: string;
  cart_total: number;
  currency: string;
  expires_at: string;
  trace_sha256: string;
  merchant_authorization: string;
  status: string;
};

let nextId = 1;

async function rpc<T = unknown>(method: string, params?: unknown): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${ENDPOINT}: ${await res.text()}`);
  }
  const json = (await res.json()) as JsonRpcResponse<T>;
  if (json.error) throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
  if (json.result === undefined) throw new Error(`No result for ${method}`);
  return json.result;
}

async function callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = await rpc<ToolCallResult<T>>('tools/call', { name, arguments: args });
  if (r.isError) throw new Error(`tools/call ${name} failed: ${r.content?.[0]?.text}`);
  if (r.structuredContent !== undefined) return r.structuredContent;
  const text = r.content?.[0]?.text;
  if (!text) throw new Error(`tools/call ${name} returned no content`);
  return JSON.parse(text) as T;
}

function describeSignature(jwt: string): string {
  if (!jwt) return 'missing';
  if (jwt === 'demo-unsigned-mandate') {
    return 'demo-unsigned (set MERCHANT_PRIVATE_KEY to produce a real RS256 JWT)';
  }
  const parts = jwt.split('.');
  if (parts.length !== 3) return `unrecognized (${parts.length} segments)`;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      typ?: string;
    };
    return `RS256 JWT (alg=${header.alg ?? '?'}, typ=${header.typ ?? '?'}, sig length=${parts[2].length})`;
  } catch {
    return 'RS256 JWT (header not decodable)';
  }
}

function pad(label: string): string {
  return (label + ' '.repeat(22)).slice(0, 22);
}

/*
 * Illustrative Swiggy Instamart cart. Built in code — no Swiggy MCP call, no
 * Swiggy API call, no credentials read. Item names and prices are placeholders
 * to demonstrate the trace shape. Replace with output from a real Swiggy MCP
 * in production.
 */
const SAMPLE_CART = {
  provider: 'swiggy-instamart',
  vertical: 'grocery',
  user_intent:
    'Order 2L milk, brown bread, and bananas for tomorrow morning delivery, under 500 INR.',
  constraints: {
    delivery_window: 'tomorrow 07:00-10:00 IST',
    max_total_inr: 500,
    diet: ['vegetarian'],
  },
  selected_items: [
    { name: 'Amul Taaza Toned Milk 2L (illustrative)', quantity: 1, unit_price: 116, line_total: 116 },
    { name: 'Britannia Brown Bread 400g (illustrative)', quantity: 1, unit_price: 55, line_total: 55 },
    { name: 'Robusta Bananas 6 pcs (illustrative)', quantity: 1, unit_price: 49, line_total: 49 },
  ],
  cart_total: 220,
  currency: 'INR',
  tool_plan: [
    { tool: 'swiggy.instamart.search_items', args: { query: 'milk 2L' } },
    { tool: 'swiggy.instamart.search_items', args: { query: 'brown bread' } },
    { tool: 'swiggy.instamart.search_items', args: { query: 'bananas' } },
    { tool: 'swiggy.instamart.build_cart', args: { skus: ['<sku1>', '<sku2>', '<sku3>'] } },
  ],
  requires_user_confirmation: true,
} as const;

async function main() {
  console.log('Zolofy commerce-trace proof');
  console.log('endpoint:', ENDPOINT);
  console.log();

  console.log('1. initialize');
  const init = await rpc<{ protocolVersion: string; serverInfo: { name: string; version: string } }>(
    'initialize',
    {
      protocolVersion: '2025-03-26',
      clientInfo: { name: 'zolofy-commerce-trace-proof', version: '1.0.0' },
    }
  );
  console.log(`   server: ${init.serverInfo.name} ${init.serverInfo.version}`);
  console.log();

  console.log('2. tools/list — confirming create_commerce_trace is exposed');
  const list = await rpc<{ tools: { name: string }[] }>('tools/list');
  const found = list.tools.find((t) => t.name === 'create_commerce_trace');
  if (!found) {
    throw new Error('create_commerce_trace tool not advertised by /api/mcp');
  }
  console.log('   tool advertised: create_commerce_trace');
  console.log();

  console.log('3. tools/call create_commerce_trace (no Swiggy call made)');
  console.log(`   building local cart with ${SAMPLE_CART.selected_items.length} items, total ${SAMPLE_CART.cart_total} ${SAMPLE_CART.currency}`);
  const trace = await callTool<CommerceTrace>('create_commerce_trace', SAMPLE_CART);
  console.log();

  console.log('signed trace summary');
  console.log(pad('trace_id') + trace.trace_id);
  console.log(pad('provider') + trace.provider);
  console.log(pad('vertical') + trace.vertical);
  console.log(pad('cart_total') + `${trace.cart_total} ${trace.currency}`);
  console.log(pad('expires_at') + trace.expires_at);
  console.log(pad('trace_sha256') + trace.trace_sha256);
  console.log(pad('status') + trace.status);
  console.log(pad('signature') + describeSignature(trace.merchant_authorization));
  console.log();

  console.log('boundary check');
  console.log('   no checkout call was made.');
  console.log('   no Swiggy credentials were read.');
  console.log('   the trace is now ready for explicit user approval in Claude Desktop.');
}

main().catch((err) => {
  console.error('proof failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
