import type {
  CommandResult,
  ConfigureItemCommandInput,
  PrepareConfirmationCommandResult,
  ResolveExistingCartCommandInput,
  ResolveExistingCartCommandResult,
  SwiggyVibeExperience,
  UpdateCartCommandInput,
} from '../contract';

export const SYNTHETIC_FIXTURE_NOTICE =
  'Synthetic contract fixture. Contains no captured provider payloads or customer PII.';

const foodCart = {
  providerCartRef: 'synthetic-food-cart-001',
  digest: 'synthetic-food-digest-001',
  domain: 'food',
  addressId: 'synthetic-address-001',
  items: [{
    cartItemId: 'synthetic-food-cart-item-001',
    providerReferences: {
      menuItemId: 'synthetic-food-item-001',
      restaurantId: 'synthetic-food-provider-001',
    },
    title: 'Synthetic Vegetarian Dinner Set',
    quantity: 1,
    configurationDisplay: ['Serves 3', 'Medium spice'],
    unitPrice: { displayText: '₹620', source: 'swiggy' },
    linePrice: { displayText: '₹620', source: 'swiggy' },
  }],
  subtotal: { displayText: '₹620', source: 'swiggy' },
  discounts: [{
    label: 'Synthetic provider offer',
    amount: { displayText: '-₹38', source: 'swiggy' },
  }],
  fees: [{
    label: 'Synthetic provider fee',
    amount: { displayText: '₹56', source: 'swiggy' },
  }],
  total: { displayText: '₹638', source: 'swiggy' },
  eta: { displayText: '30–35 min', source: 'swiggy' },
  providerDisplayNotes: ['Synthetic provider-authored cart display.'],
  observedAt: '2026-08-29T10:01:00.000Z',
} as const;

const instamartCart = {
  providerCartRef: 'synthetic-instamart-cart-001',
  digest: 'synthetic-instamart-digest-001',
  domain: 'instamart',
  addressId: 'synthetic-address-001',
  items: [
    {
      cartItemId: 'synthetic-instamart-cart-item-001',
      providerReferences: {
        spinId: 'synthetic-instamart-spin-001',
        skuId: 'synthetic-instamart-sku-001',
      },
      title: 'Synthetic Party Snacks Bundle',
      quantity: 2,
      configurationDisplay: ['Vegetarian'],
      unitPrice: { displayText: '₹210', source: 'swiggy' },
      linePrice: { displayText: '₹420', source: 'swiggy' },
    },
    {
      cartItemId: 'synthetic-instamart-cart-item-002',
      providerReferences: {
        spinId: 'synthetic-instamart-spin-002',
        skuId: 'synthetic-instamart-sku-002',
      },
      title: 'Synthetic Sparkling Drinks Pack',
      quantity: 1,
      configurationDisplay: ['6 cans'],
      unitPrice: { displayText: '₹330', source: 'swiggy' },
      linePrice: { displayText: '₹330', source: 'swiggy' },
    },
  ],
  subtotal: { displayText: '₹750', source: 'swiggy' },
  discounts: [{
    label: 'Synthetic provider offer',
    amount: { displayText: '-₹20', source: 'swiggy' },
  }],
  fees: [{
    label: 'Synthetic provider fee',
    amount: { displayText: '₹62', source: 'swiggy' },
  }],
  total: { displayText: '₹792', source: 'swiggy' },
  eta: { displayText: '20–30 min', source: 'swiggy' },
  providerDisplayNotes: ['Synthetic provider-authored cart display.'],
  observedAt: '2026-08-29T10:01:30.000Z',
} as const;

const foodEvaluations = [{
  constraintId: 'synthetic-constraint-food-vegetarian',
  status: 'satisfied',
  displayText: 'Provider display identifies the selected item as vegetarian.',
}, {
  constraintId: 'synthetic-constraint-food-budget',
  status: 'unknown',
  displayText: 'Opaque provider money displays are not parsed to evaluate budgets.',
}] as const;

const instamartEvaluations = [{
  constraintId: 'synthetic-constraint-instamart-vegetarian',
  status: 'satisfied',
  displayText: 'Provider display identifies the selected snack as vegetarian.',
}, {
  constraintId: 'synthetic-constraint-instamart-speed',
  status: 'unknown',
  displayText: 'The provider ETA remains an opaque display value.',
}] as const;

export const SYNTHETIC_MULTI_PLAN_EXPERIENCE = {
  contractVersion: '0.1.0',
  experienceId: 'synthetic-experience-001',
  connectionStatus: 'connected',
  selectedAddressId: 'synthetic-address-001',
  addresses: [{
    addressId: 'synthetic-address-001',
    displayLabel: 'Synthetic saved place',
    displaySubtitle: 'Saved delivery location',
    providerReferencesByDomain: {
      food: { addressId: 'synthetic-food-address-001' },
      instamart: { addressId: 'synthetic-instamart-address-001' },
    },
  }],
  plans: [
    {
      planId: 'synthetic-plan-food-001',
      domain: 'food',
      title: 'Synthetic vegetarian dinner',
      intent: 'Vegetarian dinner for friends, delivered as soon as possible.',
      status: 'confirmation_ready',
      constraints: [{
        constraintId: 'synthetic-constraint-food-vegetarian',
        strength: 'hard',
        key: 'dietary',
        displayText: 'Vegetarian food only',
        value: 'vegetarian',
        sourceText: 'Vegetarian dinner',
      }, {
        constraintId: 'synthetic-constraint-food-budget',
        strength: 'hard',
        key: 'budget',
        displayText: 'Food order under the stated budget',
        value: '₹1,000',
        sourceText: 'keep the food order under ₹1,000',
      }],
      candidates: [{
        candidateId: 'synthetic-food-candidate-001',
        providerReferences: {
          menuItemId: 'synthetic-food-item-001',
          restaurantId: 'synthetic-food-provider-001',
        },
        domain: 'food',
        title: 'Synthetic Vegetarian Dinner Set',
        description: 'Synthetic candidate for contract tests.',
        imageUrl: null,
        money: { displayText: '₹620', source: 'swiggy' },
        eta: { displayText: '30–35 min', source: 'swiggy' },
        rating: { displayText: '4.5', source: 'swiggy' },
        availabilityDisplay: 'Available',
        configurationRequired: true,
        configurationSummary: ['Serves 3', 'Medium spice'],
        configurationGroups: [{
          groupId: 'synthetic-food-config-group-spice',
          displayLabel: 'Spice level',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          providerReferences: { groupId: 'synthetic-provider-group-spice' },
          options: [{
            optionId: 'synthetic-option-spice',
            valueId: 'synthetic-value-medium',
            displayLabel: 'Medium spice',
            providerReferences: {
              groupId: 'synthetic-provider-group-spice',
              variationId: 'synthetic-provider-value-medium',
            },
          }],
        }],
      }],
      selectedCandidateId: 'synthetic-food-candidate-001',
      cart: foodCart,
      existingCart: {
        status: 'matched',
        providerCartRef: foodCart.providerCartRef,
        observedDigest: foodCart.digest,
        reconciledAt: '2026-08-29T10:01:00.000Z',
        providerCart: foodCart,
      },
      confirmation: {
        status: 'ready',
        staleReason: null,
        planId: 'synthetic-plan-food-001',
        cartDigest: foodCart.digest,
        cart: foodCart,
        constraintEvaluations: foodEvaluations,
        preparedAt: '2026-08-29T10:01:00.000Z',
        freshUntil: '2026-08-29T10:03:00.000Z',
        freshnessSeconds: 120,
      },
      freshCartReadRequired: false,
      createdAt: '2026-08-29T10:00:00.000Z',
      updatedAt: '2026-08-29T10:01:00.000Z',
    },
    {
      planId: 'synthetic-plan-instamart-001',
      domain: 'instamart',
      title: 'Synthetic snacks and drinks',
      intent: 'Vegetarian snacks and drinks for friends, delivered soon.',
      status: 'confirmation_ready',
      constraints: [{
        constraintId: 'synthetic-constraint-instamart-vegetarian',
        strength: 'hard',
        key: 'dietary',
        displayText: 'Vegetarian snacks only',
        value: 'vegetarian',
        sourceText: 'Vegetarian snacks',
      }, {
        constraintId: 'synthetic-constraint-instamart-speed',
        strength: 'soft',
        key: 'fulfillment',
        displayText: 'Deliver as soon as possible',
        value: 'as soon as possible',
        sourceText: 'deliver as soon as possible',
      }],
      candidates: [
        {
          candidateId: 'synthetic-instamart-candidate-001',
          providerReferences: {
            spinId: 'synthetic-instamart-spin-001',
            skuId: 'synthetic-instamart-sku-001',
            productId: 'synthetic-instamart-product-001',
          },
          domain: 'instamart',
          title: 'Synthetic Party Snacks Bundle',
          description: 'Synthetic candidate for contract tests.',
          imageUrl: null,
          money: { displayText: '₹210', source: 'swiggy' },
          eta: { displayText: '20–30 min', source: 'swiggy' },
          rating: { displayText: '4.3', source: 'swiggy' },
          availabilityDisplay: 'Available',
          configurationRequired: false,
          configurationSummary: ['Vegetarian'],
          configurationGroups: [],
        },
        {
          candidateId: 'synthetic-instamart-candidate-002',
          providerReferences: {
            spinId: 'synthetic-instamart-spin-002',
            skuId: 'synthetic-instamart-sku-002',
            productId: 'synthetic-instamart-product-002',
          },
          domain: 'instamart',
          title: 'Synthetic Sparkling Drinks Pack',
          description: 'Synthetic candidate for contract tests.',
          imageUrl: null,
          money: { displayText: '₹330', source: 'swiggy' },
          eta: { displayText: '20–30 min', source: 'swiggy' },
          rating: { displayText: '4.3', source: 'swiggy' },
          availabilityDisplay: 'Available',
          configurationRequired: false,
          configurationSummary: ['6 cans'],
          configurationGroups: [],
        },
      ],
      selectedCandidateId: 'synthetic-instamart-candidate-001',
      cart: instamartCart,
      existingCart: {
        status: 'matched',
        providerCartRef: instamartCart.providerCartRef,
        observedDigest: instamartCart.digest,
        reconciledAt: '2026-08-29T10:01:30.000Z',
        providerCart: instamartCart,
      },
      confirmation: {
        status: 'ready',
        staleReason: null,
        planId: 'synthetic-plan-instamart-001',
        cartDigest: instamartCart.digest,
        cart: instamartCart,
        constraintEvaluations: instamartEvaluations,
        preparedAt: '2026-08-29T10:01:30.000Z',
        freshUntil: '2026-08-29T10:03:30.000Z',
        freshnessSeconds: 120,
      },
      freshCartReadRequired: false,
      createdAt: '2026-08-29T10:00:05.000Z',
      updatedAt: '2026-08-29T10:01:30.000Z',
    },
  ],
  history: [{
    historyId: 'synthetic-history-001',
    command: 'createPlan',
    requestId: 'synthetic-request-create-food-001',
    planId: 'synthetic-plan-food-001',
    outcome: 'succeeded',
    occurredAt: '2026-08-29T10:00:00.000Z',
  }, {
    historyId: 'synthetic-history-002',
    command: 'createPlan',
    requestId: 'synthetic-request-create-instamart-001',
    planId: 'synthetic-plan-instamart-001',
    outcome: 'succeeded',
    occurredAt: '2026-08-29T10:00:05.000Z',
  }],
  createdAt: '2026-08-29T10:00:00.000Z',
  updatedAt: '2026-08-29T10:01:30.000Z',
} as const satisfies SwiggyVibeExperience;

export const SYNTHETIC_REAUTHENTICATED_EXPERIENCE = {
  ...SYNTHETIC_MULTI_PLAN_EXPERIENCE,
  connectionStatus: 'connected',
  plans: SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans.map((plan) => ({
    ...plan,
    status: 'cart_ready' as const,
    existingCart: { ...plan.existingCart, status: 'refresh_required' as const },
    confirmation: {
      ...plan.confirmation,
      status: 'stale' as const,
      staleReason: 'reauthenticated' as const,
    },
    freshCartReadRequired: true,
  })),
  updatedAt: '2026-08-29T10:05:00.000Z',
} satisfies SwiggyVibeExperience;

export const SYNTHETIC_CONFIGURE_ITEM_INPUT = {
  requestId: 'synthetic-request-configure-001',
  experienceId: SYNTHETIC_MULTI_PLAN_EXPERIENCE.experienceId,
  planId: 'synthetic-plan-food-001',
  cartItemId: 'synthetic-food-cart-item-001',
  configuration: [{
    optionId: 'synthetic-option-spice',
    valueId: 'synthetic-value-medium',
  }],
  expectedDigest: foodCart.digest,
} as const satisfies ConfigureItemCommandInput;

export const SYNTHETIC_UPDATE_CART_INPUT = {
  requestId: 'synthetic-request-cart-001',
  experienceId: SYNTHETIC_MULTI_PLAN_EXPERIENCE.experienceId,
  planId: 'synthetic-plan-instamart-001',
  expectedDigest: instamartCart.digest,
  mutation: {
    kind: 'set_quantity',
    cartItemId: 'synthetic-instamart-cart-item-001',
    quantity: 2,
  },
} as const satisfies UpdateCartCommandInput;

export const SYNTHETIC_ADD_TO_CART_INPUT = {
  requestId: 'synthetic-request-cart-add-001',
  experienceId: SYNTHETIC_MULTI_PLAN_EXPERIENCE.experienceId,
  planId: 'synthetic-plan-instamart-001',
  expectedDigest: instamartCart.digest,
  mutation: {
    kind: 'add',
    providerReferences: {
      spinId: 'synthetic-instamart-spin-001',
      skuId: 'synthetic-instamart-sku-001',
    },
    quantity: 1,
  },
} as const satisfies UpdateCartCommandInput;

export const SYNTHETIC_ADOPT_EXISTING_CART_INPUT = {
  requestId: 'synthetic-request-reconcile-adopt-001',
  experienceId: SYNTHETIC_MULTI_PLAN_EXPERIENCE.experienceId,
  planId: 'synthetic-plan-food-001',
  resolution: 'adopt',
  expectedDigest: foodCart.digest,
} as const satisfies ResolveExistingCartCommandInput;

export const SYNTHETIC_REPLACE_EXISTING_CART_INPUT = {
  requestId: 'synthetic-request-reconcile-replace-001',
  experienceId: SYNTHETIC_MULTI_PLAN_EXPERIENCE.experienceId,
  planId: 'synthetic-plan-instamart-001',
  resolution: 'replace',
  expectedDigest: instamartCart.digest,
} as const satisfies ResolveExistingCartCommandInput;

const syntheticAdoptedFoodPlan = {
  ...SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[0],
  status: 'cart_ready',
  existingCart: {
    ...SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[0].existingCart,
    status: 'adopted',
  },
  confirmation: null,
  updatedAt: '2026-08-29T10:02:00.000Z',
} as const;

export const SYNTHETIC_RESOLVE_EXISTING_CART_RESULT = {
  ok: true,
  requestId: SYNTHETIC_ADOPT_EXISTING_CART_INPUT.requestId,
  data: {
    plan: syntheticAdoptedFoodPlan,
    existingCart: syntheticAdoptedFoodPlan.existingCart,
    cart: foodCart,
    digest: foodCart.digest,
  },
} as const satisfies ResolveExistingCartCommandResult;

export const SYNTHETIC_PREPARE_CONFIRMATION_RESULT = {
  ok: true,
  requestId: 'synthetic-request-confirmation-001',
  data: {
    experience: SYNTHETIC_MULTI_PLAN_EXPERIENCE,
    plan: SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[0],
    preview: SYNTHETIC_MULTI_PLAN_EXPERIENCE.plans[0].confirmation,
  },
} as const satisfies PrepareConfirmationCommandResult;

export const SYNTHETIC_COMMAND_ERROR_RESULT = {
  ok: false,
  requestId: 'synthetic-request-error-001',
  error: {
    code: 'CART_RECONCILIATION_REQUIRED',
    message: 'Synthetic provider cart requires explicit adopt or replace resolution.',
    retryable: false,
    details: { expectedDigest: 'synthetic-cart-digest-prior' },
  },
} as const satisfies CommandResult<never>;
