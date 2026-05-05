import { NextResponse } from 'next/server';
import { getMerchantKeyDiagnostics } from '../../mandate/merchantSigning';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Temporary, key-safe diagnostic endpoint. Returns ONLY booleans + environment
// labels. Never reads, returns, or logs the key material itself.
export async function GET() {
  const diag = getMerchantKeyDiagnostics();
  return NextResponse.json(diag, {
    headers: {
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    },
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    },
  });
}
