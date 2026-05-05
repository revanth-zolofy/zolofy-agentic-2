import { NextResponse } from 'next/server';
import { TOOLS, CORS_HEADERS } from '../_tools';

export const runtime = 'nodejs';

// GET /api/mcp/tools — discovery endpoint listing every MCP tool the server exposes.
// Useful for clients that want to introspect capabilities without the JSON-RPC handshake.
export async function GET() {
  return NextResponse.json(
    {
      mcp_endpoint: '/api/mcp',
      transport: 'mcp',
      count: TOOLS.length,
      tools: TOOLS,
    },
    { headers: CORS_HEADERS }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
