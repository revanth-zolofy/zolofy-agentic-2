import { NextResponse } from 'next/server';

export async function GET() {
  const ucpProfile = {
    ucp_version: '2026-04-08',
    profile: 'dev.ucp',
    capabilities: {
      'dev.ucp.shopping.checkout': {
        version: '2026-04-08',
        endpoints: {
          zolly: '/api/zolly',
          mandate: '/api/mandate',
          ucp_keys: '/.well-known/ucp-keys',
          mandate_docs: '/api/docs/mandate',
          cpq_docs: '/api/docs/cpq',
        },
      },
    },
    services: [
      {
        name: 'zolofy-mcp',
        transport: 'mcp',
        endpoint: 'https://zolofy.co/api/mcp',
        discovery: 'https://zolofy.co/api/mcp/tools',
        description:
          'Zolofy commerce capabilities exposed as MCP tools (list_products, resolve_price, create_checkout_mandate, validate_mandate).',
      },
    ],
  };

  return NextResponse.json(ucpProfile, {
    headers: { 'Content-Type': 'application/json' },
  });
}
