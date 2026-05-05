import { NextRequest, NextResponse } from 'next/server';
import { TOOLS, callTool, CORS_HEADERS } from './_tools';

export const runtime = 'nodejs';

const MCP_SERVER_INFO = {
  name: 'zolofy-mcp',
  version: '1.0.0',
};

const PROTOCOL_VERSION = '2025-03-26';

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: unknown;
};

function rpcResult(id: JsonRpcId, result: unknown) {
  return { jsonrpc: '2.0' as const, id, result };
}

function rpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
) {
  return {
    jsonrpc: '2.0' as const,
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

async function handleRpc(req: JsonRpcRequest): Promise<unknown | null> {
  const isNotification = req.id === undefined || req.id === null;
  const id: JsonRpcId = req.id ?? null;
  const method = typeof req.method === 'string' ? req.method : '';

  switch (method) {
    case 'initialize': {
      return rpcResult(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO,
      });
    }

    case 'notifications/initialized':
    case 'initialized':
    case 'notifications/cancelled':
      return null;

    case 'ping':
      return rpcResult(id, {});

    case 'tools/list':
      return rpcResult(id, { tools: TOOLS });

    case 'tools/call': {
      const params = (req.params ?? {}) as {
        name?: string;
        arguments?: Record<string, unknown>;
      };
      if (!params.name || typeof params.name !== 'string') {
        return rpcError(id, -32602, 'tools/call requires params.name');
      }
      try {
        const result = await callTool(params.name, params.arguments ?? {});
        return rpcResult(id, {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
          structuredContent: result,
          isError: false,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return rpcResult(id, {
          content: [{ type: 'text', text: message }],
          isError: true,
        });
      }
    }

    default: {
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
    }
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  // Batch
  if (Array.isArray(body)) {
    const responses = await Promise.all(
      body.map((entry) =>
        handleRpc(entry as JsonRpcRequest).catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          return rpcError(
            (entry as JsonRpcRequest)?.id ?? null,
            -32603,
            message
          );
        })
      )
    );
    const filtered = responses.filter((r) => r !== null);
    if (filtered.length === 0) {
      return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
    }
    return NextResponse.json(filtered, { headers: CORS_HEADERS });
  }

  // Single
  const response = await handleRpc(body as JsonRpcRequest).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    return rpcError((body as JsonRpcRequest)?.id ?? null, -32603, message);
  });

  if (response === null) {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
  }
  return NextResponse.json(response, { headers: CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json(
    {
      transport: 'mcp',
      protocolVersion: PROTOCOL_VERSION,
      serverInfo: MCP_SERVER_INFO,
      capabilities: { tools: { listChanged: false } },
      tools: TOOLS,
      jsonrpc: {
        endpoint: '/api/mcp',
        method: 'POST',
        contentType: 'application/json',
      },
      discovery: {
        tools: '/api/mcp/tools',
      },
    },
    { headers: CORS_HEADERS }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
