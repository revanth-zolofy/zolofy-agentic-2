/**
 * external-agent-proof.ts
 *
 * Drives the public Zolofy MCP endpoint exactly as an external agent would, with
 * no SDK, no shared code, and no privileged access — only JSON-RPC over fetch.
 *
 * Run:
 *   npm run proof:agent
 *   ZOLOFY_MCP_URL=https://zolofy.co/api/mcp npm run proof:agent
 */

export {}; // ensure this file is treated as an ES module, not a global script

const ENDPOINT = process.env.ZOLOFY_MCP_URL ?? 'http://localhost:3000/api/mcp';

type JsonRpcResponse<T = unknown> = {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
};

let nextId = 1;

async function rpc<T = unknown>(
  method: string,
  params?: unknown
): Promise<T> {
  const id = nextId++;
  const body = { jsonrpc: '2.0', id, method, params };
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status} from ${ENDPOINT}: ${text}`);
  }
  const json = (await res.json()) as JsonRpcResponse<T>;
  if (json.error) {
    throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
  }
  if (json.result === undefined) {
    throw new Error(`RPC response had no result for method ${method}`);
  }
  return json.result;
}

type ToolCallResult = {
  content: { type: string; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
};

async function callTool<T = unknown>(
  name: string,
  args: Record<string, unknown>
): Promise<T> {
  const result = await rpc<ToolCallResult>('tools/call', {
    name,
    arguments: args,
  });
  if (result.isError) {
    const message = result.content?.[0]?.text ?? 'unknown tool error';
    throw new Error(`tools/call ${name} failed: ${message}`);
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent as T;
  }
  const text = result.content?.[0]?.text;
  if (!text) {
    throw new Error(`tools/call ${name} returned no content`);
  }
  return JSON.parse(text) as T;
}

type ProductVariable = {
  name: string;
  label?: string;
  role: string;
  min: number;
  max: number;
  hint: string;
};

type Product = {
  id: string;
  productName: string;
  storeName: string;
  storeLocation: string;
  productCategory: string;
  subCategory: string | null;
  unit: string;
  baseRate: number;
  currency: string;
  formula: string;
  variables: ProductVariable[];
};

type ResolvePriceResult = {
  price: number;
  currency: string;
  formula_used: string;
};

type CheckoutMandate = {
  mandate_id: string;
  merchant: { name: string; location: string };
  total: {
    currency: string;
    cpq_total_minor: number;
    signed_cpq_total_minor: number;
  };
  validity_window: { ttl_seconds: number; expires_at: string };
  merchant_authorization: string;
};

type ValidateMandateResult = {
  valid: boolean;
  expires_at: string;
  amount: number;
  currency: string;
};

function pickVariables(product: Product): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of product.variables) {
    out[v.name] = v.min;
  }
  return out;
}

function describeSignature(jwt: string): string {
  if (!jwt) return 'missing';
  if (jwt === 'demo-unsigned-mandate') {
    return 'demo-unsigned (development fallback — MERCHANT_PRIVATE_KEY not set)';
  }
  const parts = jwt.split('.');
  if (parts.length !== 3) return `unrecognized (${parts.length} segments)`;
  try {
    const headerJson = Buffer.from(parts[0], 'base64url').toString('utf8');
    const header = JSON.parse(headerJson) as { alg?: string; typ?: string };
    return `RS256 JWT (alg=${header.alg ?? '?'}, typ=${header.typ ?? '?'}, sig length=${parts[2].length})`;
  } catch {
    return 'JWT (header not decodable)';
  }
}

function pad(label: string): string {
  return (label + ' '.repeat(22)).slice(0, 22);
}

async function main() {
  console.log('Zolofy external-agent proof');
  console.log('endpoint:', ENDPOINT);
  console.log();

  console.log('1. initialize');
  const init = await rpc<{
    protocolVersion: string;
    serverInfo: { name: string; version: string };
  }>('initialize', {
    protocolVersion: '2025-03-26',
    clientInfo: { name: 'zolofy-external-agent-proof', version: '1.0.0' },
  });
  console.log(`   protocol: ${init.protocolVersion}`);
  console.log(`   server:   ${init.serverInfo.name} ${init.serverInfo.version}`);
  console.log();

  console.log('2. tools/list');
  const list = await rpc<{ tools: { name: string; description: string }[] }>(
    'tools/list'
  );
  for (const t of list.tools) {
    console.log(`   - ${t.name}: ${t.description}`);
  }
  console.log();

  console.log('3. list_products');
  const products = await callTool<Product[]>('list_products', {});
  if (products.length === 0) {
    throw new Error(
      'list_products returned 0 products — did you seed the catalog? Try `curl ' +
        ENDPOINT.replace(/\/api\/mcp$/, '/api/seed') +
        '`'
    );
  }
  const candidate =
    products.find((p) => p.variables.length > 0) ?? products[0];
  console.log(`   ${products.length} products available`);
  console.log(
    `   chose: ${candidate.productName} (${candidate.storeName}, ${candidate.storeLocation})`
  );
  console.log();

  const variables = pickVariables(candidate);
  console.log('4. resolve_price');
  console.log(`   variables: ${JSON.stringify(variables)}`);
  const priced = await callTool<ResolvePriceResult>('resolve_price', {
    productId: candidate.id,
    variables,
  });
  console.log(
    `   price:    ${priced.price} ${priced.currency} (formula: ${priced.formula_used})`
  );
  console.log();

  console.log('5. create_checkout_mandate');
  const mandate = await callTool<CheckoutMandate>('create_checkout_mandate', {
    productId: candidate.id,
    variables,
  });
  console.log(`   mandate_id:  ${mandate.mandate_id}`);
  console.log(`   merchant:    ${mandate.merchant.name} / ${mandate.merchant.location}`);
  console.log(
    `   total:       ${mandate.total.cpq_total_minor / 100} ${mandate.total.currency}`
  );
  console.log(`   expires_at:  ${mandate.validity_window.expires_at}`);
  console.log(`   ttl_seconds: ${mandate.validity_window.ttl_seconds}`);
  console.log(`   signature:   ${describeSignature(mandate.merchant_authorization)}`);
  console.log();

  console.log('6. validate_mandate');
  const validity = await callTool<ValidateMandateResult>('validate_mandate', {
    mandate_id: mandate.mandate_id,
  });
  console.log(`   valid:       ${validity.valid}`);
  console.log(`   expires_at:  ${validity.expires_at}`);
  console.log(`   amount:      ${validity.amount} ${validity.currency}`);
  console.log();

  console.log('proof summary');
  console.log(pad('product') + candidate.productName);
  console.log(pad('store') + `${candidate.storeName} (${candidate.storeLocation})`);
  console.log(pad('variables') + JSON.stringify(variables));
  console.log(pad('price') + `${priced.price} ${priced.currency}`);
  console.log(pad('mandate_id') + mandate.mandate_id);
  console.log(pad('expires_at') + mandate.validity_window.expires_at);
  console.log(pad('signature') + describeSignature(mandate.merchant_authorization));
  console.log(pad('still_valid') + validity.valid);
}

main().catch((err) => {
  console.error('proof failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
