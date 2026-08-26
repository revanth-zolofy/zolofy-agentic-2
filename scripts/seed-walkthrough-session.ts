/**
 * Seed the ONE canonical Commerce Session that /walkthrough narrates.
 *
 * SYNTHETIC DATA ONLY. Creates a single three-night Session against the
 * already-published Walkthrough Inn contract and walks it the full length of
 * the Checkpoint 1 spine:
 *
 *   resolution -> quote created -> merchant approval -> buyer authorization
 *   -> mandate issued -> mock execution -> mandate consumed -> succeeded
 *
 * It prints the resulting session id, which must then be pinned as
 * OC_DEMO_SESSION_ID. The public walkthrough reads that id and nothing else:
 * it never scans for "the most recent successful session", so a later re-seed
 * cannot silently swap the transaction the public page presents.
 *
 * Runs through the same server application layer the HTTP routes use, so it
 * needs no dev server and no deployment. Execution uses the mock adapter only;
 * nothing here touches a payment provider.
 *
 * Required environment:
 *   DATABASE_URL          the target Postgres (the hosted demo database)
 *   MERCHANT_PRIVATE_KEY  RSA private key used to sign Core Mandates
 *
 * Optional:
 *   DEMO_MERCHANT_SLUG    merchant id (default walkthrough-inn)
 *   WALKTHROUGH_NIGHTS    nights to resolve (default 3)
 *
 * The merchant must already be published — run seed-opencommerce-demo.ts
 * first if it is not.
 */

import {
  approveCoreQuote,
  authorizeCoreSession,
  createPublicCommerceSession,
  executeCoreMandate,
  readPublishedCoreContract,
} from '../app/opencommerce/_server/application';

const MERCHANT = process.env.DEMO_MERCHANT_SLUG ?? 'walkthrough-inn';
const NIGHTS = Number(process.env.WALKTHROUGH_NIGHTS ?? '3');

/* A generous window: the Mandate must still be usable when execution runs a
 * moment later, and the recorded expiry is what the page will display. */
const MANDATE_TTL_SECONDS = 900;

function required(name: string): void {
  if ((process.env[name] ?? '').trim() === '') {
    throw new Error(`${name} is required. Set it in the shell that runs this script.`);
  }
}

const runId = Date.now().toString(36);
let step = 0;
const key = (label: string) => `walkthrough:${runId}:${label}:${step++}`;

async function main(): Promise<void> {
  required('DATABASE_URL');
  required('MERCHANT_PRIVATE_KEY');
  if (!Number.isSafeInteger(NIGHTS) || NIGHTS < 1) {
    throw new Error('WALKTHROUGH_NIGHTS must be a positive integer');
  }

  const contract = await readPublishedCoreContract(MERCHANT);
  if (contract === null) {
    throw new Error(
      `No published Core contract for "${MERCHANT}". Run scripts/seed-opencommerce-demo.ts first.`,
    );
  }
  console.log(`contract   ${contract.contract_id} v${contract.version}`);

  /* 1 - resolution and quote creation, exactly as a public Session does it. */
  const created = await createPublicCommerceSession({
    merchantId: MERCHANT,
    operationKey: key('session'),
    intent: `I need a room for ${NIGHTS} nights.`,
    inputs: { nights: NIGHTS },
  });
  const sessionId = created.session.session_id;
  const quoteId = created.session.quote_id;
  const grant = created.authorization_grant;
  if (quoteId === undefined || grant === undefined) {
    throw new Error(`Session ${sessionId} did not resolve to an authorizable Quote`);
  }
  console.log(`session    ${sessionId}`);
  console.log(`quote      ${quoteId}`);

  /* 2 - merchant approval: the merchant stands behind these exact terms. */
  await approveCoreQuote({ merchantId: MERCHANT, quoteId, operationKey: key('approve') });
  console.log('approved   merchant authority recorded');

  /* 3 - buyer authorization, which is also what issues the Mandate. The grant
   *     is consumed here and never leaves this process. */
  const authorized = await authorizeCoreSession({
    merchantId: MERCHANT,
    sessionId,
    quoteId,
    grant,
    operationKey: key('authorize'),
    ttlSeconds: MANDATE_TTL_SECONDS,
  });
  const mandateId = authorized.mandate.body.mandate_id;
  console.log(`authorized mandate ${mandateId} (${authorized.mandate.status})`);

  /* 4 - execution through the mock adapter, consuming the Mandate. */
  const executed = await executeCoreMandate({
    merchantId: MERCHANT,
    sessionId,
    mandateId,
    operationKey: key('execute'),
  });
  console.log(`executed   ${executed.execution.state} via adapter "${executed.execution.adapter_id}"`);

  console.log('\nCanonical walkthrough session');
  console.log('─────────────────────────────');
  console.log(`OC_DEMO_SESSION_ID=${sessionId}`);
  console.log('\nPin that value in the environment /walkthrough runs in.');
  console.log('Synthetic data only; mock execution only; no real payment was made.');
}

void main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
