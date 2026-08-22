/**
 * Seed the OpenCommerce controlled-demo dataset.
 *
 * SYNTHETIC DATA ONLY. Publishes one fictional merchant ("Walkthrough Inn")
 * and walks it through the Checkpoint 1 spine to leave five Commerce Sessions,
 * one in each demo-relevant state.
 *
 * Runs against whatever DATABASE_URL points at, through the same server
 * application layer the HTTP routes use — so it needs no dev server, no
 * deployment, and no Docker. Execution uses the mock adapter only; nothing
 * here touches a payment provider.
 *
 * Required environment:
 *   DATABASE_URL          the target Postgres (e.g. the hosted Neon demo DB)
 *   MERCHANT_PRIVATE_KEY  RSA private key used to sign Core Mandates
 *
 * Optional:
 *   DEMO_BASE_URL         base for the printed buyer links
 *                         (default https://zolofy-agentic-opencommerce.vercel.app)
 *   DEMO_MERCHANT_SLUG    merchant id to seed (default walkthrough-inn)
 *
 * Safe to re-run: publication and approval are idempotent by operation key,
 * and each run creates a fresh set of Sessions.
 */

import { randomUUID } from 'node:crypto';

import {
  approveCoreQuote,
  authorizeCoreSession,
  createPublicCommerceSession,
  executeCoreMandate,
  publishLegacyContract,
} from '../app/opencommerce/_server/application';

const MERCHANT = process.env.DEMO_MERCHANT_SLUG ?? 'walkthrough-inn';
const BASE_URL = (process.env.DEMO_BASE_URL ?? 'https://zolofy-agentic-opencommerce.vercel.app')
  .replace(/\/+$/, '');
const CONTRACT_VERSION = 41;
const NIGHTLY_RATE = 182.5;

function required(name: string): void {
  if ((process.env[name] ?? '').trim() === '') {
    throw new Error(`${name} is required. Set it in the shell that runs this script.`);
  }
}

const confirmed = () => ({
  sourceUrl: 'https://example.test/rates',
  sourceTitle: 'Rates',
  confidence: 'medium' as const,
  reviewStatus: 'confirmed' as const,
  provider: 'firecrawl' as const,
  extractedAt: '2026-08-04T09:00:00.000Z',
});

function legacyContract() {
  return {
    merchantSlug: MERCHANT,
    channel: 'published',
    version: CONTRACT_VERSION,
    updatedAt: '2026-08-05T10:00:00.000Z',
    publishedAt: '2026-08-05T10:00:00.000Z',
    merchant: {
      slug: MERCHANT,
      name: 'Walkthrough Inn',
      currency: 'USD',
      disclaimer: 'Synthetic demonstration merchant. Not a real business.',
      source: 'website_import',
      createdAt: '2026-08-04T08:00:00.000Z',
      namespaces: { sessions: 'ses_wt', traces: 'trc_wt' },
      offeringTypes: [{
        key: 'rooms',
        label: 'Rooms',
        labelSingular: 'Room',
        fields: [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'base_rate', label: 'Base rate', type: 'money', required: true },
        ],
        listColumns: ['name', 'base_rate'],
      }],
      flows: [{
        key: 'stay',
        label: 'Stay',
        description: 'Resolve a room for a number of nights.',
        samplePrompts: ['Two nights in the garden room'],
        variables: [{
          key: 'nights', label: 'Nights', type: 'number',
          required: true, min: 1, max: 30, question: 'How many nights?',
        }],
        slots: [{
          key: 'room', label: 'Room', offeringType: 'rooms', required: true,
          prefer: [{ field: 'base_rate', direction: 'asc' }],
          price: { field: 'base_rate', multiplyBy: ['nights'], unitNote: '/ night' },
        }],
        handoff: { label: 'Request booking', note: 'Synthetic demonstration only' },
      }],
      provenance: { currency: confirmed() },
    },
    offerings: [{
      id: 'room_standard',
      type: 'rooms',
      status: 'active',
      values: { name: 'Garden room', base_rate: NIGHTLY_RATE },
      provenance: { name: confirmed(), base_rate: confirmed() },
    }],
  };
}

const review = {
  merchant_id: MERCHANT,
  legacy_version: CONTRACT_VERSION,
  flow_key: 'stay',
  currency: 'confirmed',
  generated_projection: 'confirmed',
  reviewed_at: '2026-08-05T10:30:00.000Z',
} as const;

const runId = Date.now().toString(36);
let step = 0;
const key = (label: string) => `seed:${runId}:${label}:${step++}`;

/** One Session, resolved from the published contract. */
async function openSession(nights: number) {
  const result = await createPublicCommerceSession({
    merchantId: MERCHANT,
    operationKey: key('session'),
    intent: `${nights} night${nights === 1 ? '' : 's'} in the garden room`,
    inputs: { nights },
  });
  const sessionId = result.session.session_id;
  const quoteId = result.session.quote_id;
  const grant = result.authorization_grant;
  if (quoteId === undefined || grant === undefined) {
    throw new Error(`Session ${sessionId} did not resolve to an authorizable Quote`);
  }
  return { sessionId, quoteId, grant };
}

const buyerLink = (sessionId: string, grant?: string) =>
  `${BASE_URL}/q/${encodeURIComponent(sessionId)}?m=${encodeURIComponent(MERCHANT)}`
  + (grant === undefined ? '' : `#${grant}`);

async function main(): Promise<void> {
  required('DATABASE_URL');
  required('MERCHANT_PRIVATE_KEY');

  console.log(`Seeding synthetic demo merchant "${MERCHANT}"`);
  console.log(`Buyer links will be printed against ${BASE_URL}\n`);

  const published = await publishLegacyContract({
    merchantId: MERCHANT,
    operationKey: `seed:publish:${CONTRACT_VERSION}`,
    legacyContract: legacyContract(),
    flowKey: 'stay',
    review,
  });
  console.log(`published  ${published.contract_id} v${published.version} (${published.status})`);

  /* A — resolved, awaiting merchant approval. */
  const awaiting = await openSession(2);

  /* B — merchant-approved and authorizable; the grant is still live. */
  const authorizable = await openSession(2);
  await approveCoreQuote({
    merchantId: MERCHANT, quoteId: authorizable.quoteId, operationKey: key('approve'),
  });

  /* C — buyer-authorized, Mandate active, nothing executed. */
  const active = await openSession(2);
  await approveCoreQuote({ merchantId: MERCHANT, quoteId: active.quoteId, operationKey: key('approve') });
  await authorizeCoreSession({
    merchantId: MERCHANT,
    sessionId: active.sessionId,
    quoteId: active.quoteId,
    grant: active.grant,
    operationKey: key('authorize'),
    ttlSeconds: 900,
  });

  /* D — executed through the mock adapter, Mandate consumed. */
  const consumed = await openSession(2);
  await approveCoreQuote({ merchantId: MERCHANT, quoteId: consumed.quoteId, operationKey: key('approve') });
  const consumedAuth = await authorizeCoreSession({
    merchantId: MERCHANT,
    sessionId: consumed.sessionId,
    quoteId: consumed.quoteId,
    grant: consumed.grant,
    operationKey: key('authorize'),
    ttlSeconds: 900,
  });
  const executed = await executeCoreMandate({
    merchantId: MERCHANT,
    sessionId: consumed.sessionId,
    mandateId: consumedAuth.mandate.body.mandate_id,
    operationKey: key('execute'),
  });
  console.log(`executed   ${executed.execution.state} via adapter "${executed.execution.adapter_id}"`);

  /* E — Mandate allowed to lapse for real, via a one-second TTL. No row is
   *     edited: expiry is genuine, and the trace records it lazily on read. */
  const expired = await openSession(2);
  await approveCoreQuote({ merchantId: MERCHANT, quoteId: expired.quoteId, operationKey: key('approve') });
  await authorizeCoreSession({
    merchantId: MERCHANT,
    sessionId: expired.sessionId,
    quoteId: expired.quoteId,
    grant: expired.grant,
    operationKey: key('authorize'),
    ttlSeconds: 1,
  });
  await new Promise((resolve) => setTimeout(resolve, 1_500));

  console.log('\nDemo links');
  console.log('──────────');
  console.log(`merchant workspace   ${BASE_URL}/opencommerce/${MERCHANT}`);
  console.log(`awaiting approval    ${buyerLink(awaiting.sessionId, awaiting.grant)}`);
  console.log(`authorizable         ${buyerLink(authorizable.sessionId, authorizable.grant)}`);
  console.log(`authorized / active  ${buyerLink(active.sessionId)}`);
  console.log(`executed / consumed  ${buyerLink(consumed.sessionId)}`);
  console.log(`expired              ${buyerLink(expired.sessionId)}`);
  console.log('\nSeed complete. Synthetic data only; mock execution only.');
}

void main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
