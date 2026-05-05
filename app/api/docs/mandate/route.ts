import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET() {
  return NextResponse.json({
    name: 'Zolofy checkout mandate API',
    endpoint: '/api/mandate',
    method: 'POST',
    purpose:
      'Turn agent-provided variables into a merchant-resolved, RS256-signed checkout mandate.',
    ttl_seconds: 900,
    request: {
      single_item: {
        productId: 'Convex merchantProducts ID',
        variables: {
          rental_days: 3,
          is_chauffered: 1,
        },
      },
      multi_item: {
        bundleName: 'OPTIONAL_MACHINE_NAME',
        bundleLabel: 'Optional human-readable checkout label',
        items: [
          {
            productId: 'Convex merchantProducts ID',
            variables: {
              quantity: 2,
            },
          },
        ],
      },
    },
    response: {
      mandate_type: 'cart',
      mandate_id: 'cart_eph_<id> or cart_bundle_<id>',
      line_items: 'Resolved merchant line items in minor units',
      total: 'Resolved and signed CPQ total in minor units',
      validity_window: {
        ttl_seconds: 900,
        expires_at: 'ISO timestamp',
      },
      merchant_authorization: 'RS256 JWT bound to mandate_sha256',
    },
    proof_steps: [
      'variables received',
      'bounds validated',
      'constants injected',
      'formula evaluated',
      'amount converted to minor units',
      'mandate body hashed with SHA-256',
      'merchant authorization signed with RS256',
      '15-minute validity window opened',
    ],
  });
}
