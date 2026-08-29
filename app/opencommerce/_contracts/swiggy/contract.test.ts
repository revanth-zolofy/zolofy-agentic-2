import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SWIGGY_CONFIRMATION_FRESHNESS_SECONDS,
  SWIGGY_DOMAINS,
  SWIGGY_VIBE_COMMANDS,
  SWIGGY_VIBE_CONTRACT_VERSION,
} from './contract';
import {
  SYNTHETIC_ADD_TO_CART_INPUT,
  SYNTHETIC_ADOPT_EXISTING_CART_INPUT,
  SYNTHETIC_COMMAND_ERROR_RESULT,
  SYNTHETIC_CONFIGURE_ITEM_INPUT,
  SYNTHETIC_FIXTURE_NOTICE,
  SYNTHETIC_MULTI_PLAN_EXPERIENCE,
  SYNTHETIC_PREPARE_CONFIRMATION_RESULT,
  SYNTHETIC_REAUTHENTICATED_EXPERIENCE,
  SYNTHETIC_REPLACE_EXISTING_CART_INPUT,
  SYNTHETIC_RESOLVE_EXISTING_CART_RESULT,
  SYNTHETIC_UPDATE_CART_INPUT,
} from './fixtures';

test('freezes the version, domains and application command surface', () => {
  assert.equal(SWIGGY_VIBE_CONTRACT_VERSION, '0.1.0');
  assert.deepEqual(SWIGGY_DOMAINS, ['food', 'instamart']);
  assert.deepEqual(SWIGGY_VIBE_COMMANDS, [
    'connect',
    'disconnect',
    'selectAddress',
    'interpretIntent',
    'createPlan',
    'removePlan',
    'search',
    'selectCandidate',
    'configureItem',
    'updateCart',
    'refreshCart',
    'resolveExistingCart',
    'prepareConfirmation',
  ]);
  assert.equal(SWIGGY_VIBE_COMMANDS.length, 13);

  const prohibitedCommands = [
    'placeOrder',
    'checkout',
    'execute',
    'dispatch',
    'confirmOrder',
    'bookTable',
  ];
  assert.equal(prohibitedCommands.some((command) => (
    (SWIGGY_VIBE_COMMANDS as readonly string[]).includes(command)
  )), false);
});

test('represents food and Instamart as independent plans in one experience', () => {
  assert.deepEqual(
    SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans.map((plan) => plan.domain),
    ['food', 'instamart'],
  );

  const [foodPlan, instamartPlan] = SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans;
  assert.notEqual(foodPlan.planId, instamartPlan.planId);
  assert.notEqual(foodPlan.cart.digest, instamartPlan.cart.digest);
  assert.notEqual(foodPlan.cart.providerCartRef, instamartPlan.cart.providerCartRef);
  assert.equal(foodPlan.existingCart.providerCart, foodPlan.cart);
  assert.equal(instamartPlan.existingCart.providerCart, instamartPlan.cart);
});

test('exposes display-safe addresses with opaque references for each domain', () => {
  const [address] = SYNTHETIC_MULTI_PLAN_EXPERIENCE.addresses;

  assert.equal(address.addressId, SYNTHETIC_MULTI_PLAN_EXPERIENCE.selectedAddressId);
  assert.equal(address.displayLabel, 'Synthetic saved place');
  assert.deepEqual(Object.keys(address.providerReferencesByDomain).sort(), [
    'food',
    'instamart',
  ]);
  assert.deepEqual(
    Object.keys(address.providerReferencesByDomain.food ?? {}),
    ['addressId'],
  );
});

test('carries machine-readable configuration choices and lossless provider references', () => {
  const foodCandidate = SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[0].candidates[0];
  const [group] = foodCandidate.configurationGroups;
  const [option] = group.options;

  assert.equal(group.required, true);
  assert.equal(group.minSelections, 1);
  assert.equal(group.maxSelections, 1);
  assert.equal(option.optionId, SYNTHETIC_CONFIGURE_ITEM_INPUT.configuration[0].optionId);
  assert.equal(option.valueId, SYNTHETIC_CONFIGURE_ITEM_INPUT.configuration[0].valueId);
  assert.deepEqual(Object.keys(option.providerReferences).sort(), ['groupId', 'variationId']);

  const instamartCandidate = SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[1].candidates[0];
  assert.deepEqual(Object.keys(instamartCandidate.providerReferences).sort(), [
    'productId',
    'skuId',
    'spinId',
  ]);
  assert.deepEqual(
    Object.keys(SYNTHETIC_ADD_TO_CART_INPUT.mutation.providerReferences).sort(),
    ['skuId', 'spinId'],
  );
  assert.deepEqual(
    Object.keys(SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[1].cart.items[0].providerReferences).sort(),
    ['skuId', 'spinId'],
  );
});

test('keeps provider money, ETA and rating values opaque', () => {
  const candidate = SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[0].candidates[0];

  for (const display of [candidate.money, candidate.eta, candidate.rating]) {
    assert.deepEqual(Object.keys(display).sort(), ['displayText', 'source']);
    assert.equal(display.source, 'swiggy');
    assert.equal(typeof display.displayText, 'string');
  }
});

test('freezes ready confirmation freshness at 120 seconds', () => {
  assert.equal(SWIGGY_CONFIRMATION_FRESHNESS_SECONDS, 120);

  for (const plan of SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans) {
    assert.equal(plan.confirmation.status, 'ready');
    assert.equal(plan.confirmation.freshnessSeconds, 120);
    assert.equal(
      Date.parse(plan.confirmation.freshUntil) - Date.parse(plan.confirmation.preparedAt),
      120_000,
    );
    assert.equal(plan.confirmation.cartDigest, plan.cart.digest);
  }
});

test('requires a fresh cart read after reconnect without losing experience state', () => {
  assert.equal(
    SYNTHETIC_REAUTHENTICATED_EXPERIENCE.experienceId,
    SYNTHETIC_MULTI_PLAN_EXPERIENCE.experienceId,
  );
  assert.deepEqual(
    SYNTHETIC_REAUTHENTICATED_EXPERIENCE.plans.map((plan) => plan.planId),
    SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans.map((plan) => plan.planId),
  );
  assert.deepEqual(
    SYNTHETIC_REAUTHENTICATED_EXPERIENCE.history,
    SYNTHETIC_MULTI_PLAN_EXPERIENCE.history,
  );

  for (const plan of SYNTHETIC_REAUTHENTICATED_EXPERIENCE.plans) {
    assert.equal(plan.confirmation.status, 'stale');
    assert.equal(plan.confirmation.staleReason, 'reauthenticated');
    assert.equal(plan.freshCartReadRequired, true);
    assert.equal(plan.existingCart.status, 'refresh_required');
  }
});

test('requires request identity and optimistic digests for cart mutations', () => {
  for (const input of [
    SYNTHETIC_CONFIGURE_ITEM_INPUT,
    SYNTHETIC_UPDATE_CART_INPUT,
    SYNTHETIC_ADD_TO_CART_INPUT,
    SYNTHETIC_ADOPT_EXISTING_CART_INPUT,
    SYNTHETIC_REPLACE_EXISTING_CART_INPUT,
  ]) {
    assert.match(input.requestId, /^synthetic-request-/);
    assert.match(input.expectedDigest, /^synthetic-.*-digest-/);
  }
});

test('makes existing-cart adoption or replacement explicit and digest-guarded', () => {
  assert.equal(SYNTHETIC_ADOPT_EXISTING_CART_INPUT.resolution, 'adopt');
  assert.equal(SYNTHETIC_REPLACE_EXISTING_CART_INPUT.resolution, 'replace');
  assert.equal(
    SYNTHETIC_RESOLVE_EXISTING_CART_RESULT.data.digest,
    SYNTHETIC_ADOPT_EXISTING_CART_INPUT.expectedDigest,
  );
  assert.equal(
    SYNTHETIC_RESOLVE_EXISTING_CART_RESULT.data.existingCart.status,
    'adopted',
  );
  assert.equal(
    SYNTHETIC_RESOLVE_EXISTING_CART_RESULT.data.existingCart.providerCart,
    SYNTHETIC_RESOLVE_EXISTING_CART_RESULT.data.cart,
  );
});

test('freezes discriminated success and error command results', () => {
  assert.equal(SYNTHETIC_PREPARE_CONFIRMATION_RESULT.ok, true);
  assert.equal(
    SYNTHETIC_PREPARE_CONFIRMATION_RESULT.data.preview.status,
    'ready',
  );
  assert.equal(SYNTHETIC_COMMAND_ERROR_RESULT.ok, false);
  assert.equal(
    SYNTHETIC_COMMAND_ERROR_RESULT.error.code,
    'CART_RECONCILIATION_REQUIRED',
  );
});

test('golden fixtures are explicitly synthetic and contain no customer PII fields', () => {
  assert.match(SYNTHETIC_FIXTURE_NOTICE, /^Synthetic contract fixture\./);

  const serialized = JSON.stringify({
    experience: SYNTHETIC_MULTI_PLAN_EXPERIENCE,
    reconnect: SYNTHETIC_REAUTHENTICATED_EXPERIENCE,
    configure: SYNTHETIC_CONFIGURE_ITEM_INPUT,
    update: SYNTHETIC_UPDATE_CART_INPUT,
  });

  assert.doesNotMatch(serialized, /@[a-z0-9.-]+\.[a-z]{2,}/i);
  for (const piiKey of [
    'customerName',
    'customerPhone',
    'email',
    'phone',
    'mobile',
    'latitude',
    'longitude',
    'coordinates',
    'fullAddress',
  ]) {
    assert.equal(serialized.includes(`\"${piiKey}\"`), false);
  }
  assert.match(serialized, /synthetic-/);
});
