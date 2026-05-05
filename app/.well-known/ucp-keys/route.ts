import { createPrivateKey, createPublicKey } from 'node:crypto';
import { NextResponse } from 'next/server';
import { normalizeMerchantPrivateKeyFromEnv } from '@/app/api/mandate/merchantSigning';

export const runtime = 'nodejs';

export async function GET() {
  const pem = normalizeMerchantPrivateKeyFromEnv();
  if (!pem) {
    return NextResponse.json(
      { error: 'MERCHANT_PRIVATE_KEY is not configured' },
      { status: 503 }
    );
  }

  try {
    const publicKey = createPublicKey(createPrivateKey({ key: pem, format: 'pem' }));
    const jwk = publicKey.export({ format: 'jwk' });

    return NextResponse.json(
      {
        keys: [
          {
            ...jwk,
            use: 'sig',
            alg: 'RS256',
          },
        ],
      },
      { headers: { 'Content-Type': 'application/jwk-set+json' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: `Public key discovery failed: ${message}` },
      { status: 500 }
    );
  }
}
