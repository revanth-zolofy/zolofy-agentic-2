import { NextResponse } from 'next/server';
import { TOOLS } from '../../mcp/_tools';

export const runtime = 'nodejs';

export async function GET() {
  return NextResponse.json({
    name: 'Zolofy MCP interface',
    status: 'beta',
    endpoint: '/api/mcp',
    transport: 'JSON-RPC 2.0 over HTTP POST',
    tools: TOOLS,
  });
}
