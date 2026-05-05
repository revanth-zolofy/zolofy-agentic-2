import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET() {
  return NextResponse.json({
    name: 'Zolofy CPQ model',
    purpose:
      'Merchant-defined configuration, pricing, and quote logic for dynamic services.',
    merchant_configuration: {
      productName: 'Display name shown to agents and buyers',
      productCategory: 'Merchant category',
      unit: 'Pricing unit, such as day, guest, hour, job, or event',
      baseRate: 'Merchant-defined base price',
      currency: 'ISO currency code',
      variables: [
        {
          name: 'Machine-readable variable used in formulas',
          label: 'Human-readable label',
          role: 'time | quantity | dimension',
          min: 'Lower bound accepted by mandate creation',
          max: 'Upper bound accepted by mandate creation',
          hint: 'Agent-facing collection hint',
        },
      ],
      constants: 'Fixed merchant-owned numeric values injected at evaluation time',
      formula: 'expr-eval arithmetic expression over baseRate, variables, and constants',
    },
    evaluation: [
      'Agent extracts variable values from buyer intent.',
      'Mandate API validates those values against merchant bounds.',
      'Merchant constants and baseRate are injected server-side.',
      'Formula is evaluated deterministically.',
      'The resulting amount is converted to minor units before signing.',
    ],
    invariant: 'The LLM never calculates or authorizes price.',
  });
}
