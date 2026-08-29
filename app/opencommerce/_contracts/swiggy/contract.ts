/**
 * Frozen application contract shared by the Boss infrastructure lane and
 * the Vibe Shopping lane for Swiggy-backed planning.
 *
 * This module is types and constants only. It performs no I/O or provider
 * writes. Swiggy is authoritative for every provider display value and cart
 * snapshot.
 */

export const SWIGGY_VIBE_CONTRACT_VERSION = '0.1.0' as const;
export const SWIGGY_CONFIRMATION_FRESHNESS_SECONDS = 120 as const;

export const SWIGGY_DOMAINS = ['food', 'instamart'] as const;
export type SwiggyDomain = (typeof SWIGGY_DOMAINS)[number];

export const SWIGGY_PLAN_STATUSES = [
  'draft',
  'searching',
  'candidates_ready',
  'candidate_selected',
  'cart_ready',
  'confirmation_ready',
  'blocked',
  'error',
] as const;
export type SwiggyPlanStatus = (typeof SWIGGY_PLAN_STATUSES)[number];

export const SWIGGY_CONNECTION_STATUSES = [
  'disconnected',
  'connected',
  'reauth_required',
] as const;
export type SwiggyConnectionStatus = (typeof SWIGGY_CONNECTION_STATUSES)[number];

export const SWIGGY_EXISTING_CART_RECONCILIATION_STATUSES = [
  'not_checked',
  'absent',
  'matched',
  'conflict',
  'adopted',
  'replaced',
  'refresh_required',
] as const;
export type ExistingCartReconciliationStatus =
  (typeof SWIGGY_EXISTING_CART_RECONCILIATION_STATUSES)[number];

export type ExistingCartReconciliationState = {
  readonly status: ExistingCartReconciliationStatus;
  readonly providerCartRef: string | null;
  readonly observedDigest: string | null;
  readonly reconciledAt: string | null;
  /** The provider cart observed when this reconciliation state was produced. */
  readonly providerCart: ProviderCartSnapshot | null;
};

export type UserConstraint = {
  readonly constraintId: string;
  readonly strength: 'hard' | 'soft';
  readonly key: string;
  readonly displayText: string;
  readonly value: string | number | boolean | readonly string[];
  readonly sourceText: string | null;
};

/** Opaque provider-authored display values. Consumers must not parse or calculate them. */
export type ProviderMoneyDisplay = {
  readonly displayText: string;
  readonly source: 'swiggy';
};

export type ProviderEtaDisplay = {
  readonly displayText: string;
  readonly source: 'swiggy';
};

export type ProviderRatingDisplay = {
  readonly displayText: string;
  readonly source: 'swiggy';
};

/** Lossless opaque identifiers copied from a provider response. */
export type ProviderReferenceSet = Readonly<Record<string, string>>;

export type ProviderAddress = {
  /** Stable application identifier consumed by selectAddress. */
  readonly addressId: string;
  readonly displayLabel: string;
  readonly displaySubtitle?: string;
  /** Domain-specific provider identifiers; never address PII or coordinates. */
  readonly providerReferencesByDomain: Readonly<
    Partial<Record<SwiggyDomain, ProviderReferenceSet>>
  >;
};

export type ProviderConfigurationOption = {
  readonly optionId: string;
  readonly valueId: string;
  readonly displayLabel: string;
  readonly providerReferences: ProviderReferenceSet;
};

export type ProviderConfigurationGroup = {
  readonly groupId: string;
  readonly displayLabel: string;
  readonly required?: boolean;
  readonly minSelections?: number;
  readonly maxSelections?: number;
  readonly providerReferences: ProviderReferenceSet;
  readonly options: readonly ProviderConfigurationOption[];
};

export type ProviderCandidate = {
  readonly candidateId: string;
  readonly providerReferences: ProviderReferenceSet;
  readonly domain: SwiggyDomain;
  readonly title: string;
  readonly description: string | null;
  readonly imageUrl: string | null;
  readonly money: ProviderMoneyDisplay | null;
  readonly eta: ProviderEtaDisplay | null;
  readonly rating: ProviderRatingDisplay | null;
  readonly availabilityDisplay: string | null;
  readonly configurationRequired: boolean;
  readonly configurationSummary: readonly string[];
  readonly configurationGroups: readonly ProviderConfigurationGroup[];
};

export type ProviderCartItem = {
  readonly cartItemId: string;
  readonly providerReferences: ProviderReferenceSet;
  readonly title: string;
  readonly quantity: number;
  readonly configurationDisplay: readonly string[];
  readonly unitPrice: ProviderMoneyDisplay | null;
  readonly linePrice: ProviderMoneyDisplay | null;
};

export type ProviderCartSnapshot = {
  readonly providerCartRef: string;
  readonly digest: string;
  readonly domain: SwiggyDomain;
  readonly addressId: string;
  readonly items: readonly ProviderCartItem[];
  readonly subtotal: ProviderMoneyDisplay | null;
  readonly discounts: readonly {
    readonly label: string;
    readonly amount: ProviderMoneyDisplay;
  }[];
  readonly fees: readonly {
    readonly label: string;
    readonly amount: ProviderMoneyDisplay;
  }[];
  readonly total: ProviderMoneyDisplay;
  readonly eta: ProviderEtaDisplay | null;
  readonly providerDisplayNotes: readonly string[];
  readonly observedAt: string;
};

export type ConstraintEvaluation = {
  readonly constraintId: string;
  readonly status: 'satisfied' | 'unsatisfied' | 'unknown';
  readonly displayText: string;
};

type ConfirmationPreviewBase = {
  readonly planId: string;
  readonly cartDigest: string;
  readonly cart: ProviderCartSnapshot;
  readonly constraintEvaluations: readonly ConstraintEvaluation[];
  readonly preparedAt: string;
  readonly freshUntil: string;
  readonly freshnessSeconds: typeof SWIGGY_CONFIRMATION_FRESHNESS_SECONDS;
};

export type ConfirmationPreview =
  | (ConfirmationPreviewBase & {
    readonly status: 'ready';
    readonly staleReason: null;
  })
  | (ConfirmationPreviewBase & {
    readonly status: 'stale';
    readonly staleReason:
      | 'expired'
      | 'cart_changed'
      | 'address_changed'
      | 'reauthenticated'
      | 'refresh_required'
      | 'provider_unavailable';
  });

export type SwiggyHistoryEntry = {
  readonly historyId: string;
  readonly command: SwiggyCommandName;
  readonly requestId: string;
  readonly planId: string | null;
  readonly outcome: 'succeeded' | 'failed';
  readonly occurredAt: string;
};

export type SwiggyPlan = {
  readonly planId: string;
  readonly domain: SwiggyDomain;
  readonly title: string;
  readonly intent: string;
  readonly status: SwiggyPlanStatus;
  readonly constraints: readonly UserConstraint[];
  readonly candidates: readonly ProviderCandidate[];
  readonly selectedCandidateId: string | null;
  readonly cart: ProviderCartSnapshot | null;
  readonly existingCart: ExistingCartReconciliationState;
  readonly confirmation: ConfirmationPreview | null;
  /** True after reconnect until refreshCart returns a new provider snapshot. */
  readonly freshCartReadRequired: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type SwiggyVibeExperience = {
  readonly contractVersion: typeof SWIGGY_VIBE_CONTRACT_VERSION;
  readonly experienceId: string;
  readonly connectionStatus: SwiggyConnectionStatus;
  readonly selectedAddressId: string | null;
  readonly addresses: readonly ProviderAddress[];
  /** Independent plans; a food plan and an Instamart plan never share cart state. */
  readonly plans: readonly SwiggyPlan[];
  /** Durable application history. Reauthentication must not clear this list. */
  readonly history: readonly SwiggyHistoryEntry[];
  readonly createdAt: string;
  readonly updatedAt: string;
};

export const SWIGGY_ERROR_CODES = [
  'INVALID_REQUEST',
  'NOT_CONNECTED',
  'REAUTH_REQUIRED',
  'ADDRESS_REQUIRED',
  'PLAN_NOT_FOUND',
  'CANDIDATE_NOT_FOUND',
  'CONFIGURATION_REQUIRED',
  'CART_NOT_FOUND',
  'CART_STALE',
  'CART_RECONCILIATION_REQUIRED',
  'DIGEST_MISMATCH',
  'REQUEST_CONFLICT',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_REJECTED',
  'RATE_LIMITED',
  'TIMEOUT',
  'UNSUPPORTED',
  'UNKNOWN',
] as const;
export type SwiggyErrorCode = (typeof SWIGGY_ERROR_CODES)[number];

export type CommandError = {
  readonly code: SwiggyErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly details: Readonly<Record<string, string>>;
};

export type CommandResult<T> =
  | {
    readonly ok: true;
    readonly requestId: string;
    readonly data: T;
  }
  | {
    readonly ok: false;
    readonly requestId: string;
    readonly error: CommandError;
  };

type CommandInputBase = {
  readonly requestId: string;
  readonly experienceId: string;
};

export type ConnectCommandInput = CommandInputBase;
export type ConnectCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly reconnected: boolean;
  readonly freshCartReadRequired: boolean;
}>;

export type DisconnectCommandInput = CommandInputBase;
export type DisconnectCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
}>;

export type SelectAddressCommandInput = CommandInputBase & {
  /** Stable application address identifier from experience.addresses. */
  readonly addressId: string;
};
export type SelectAddressCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly affectedPlanIds: readonly string[];
}>;

export type InterpretIntentCommandInput = CommandInputBase & {
  readonly utterance: string;
};
export type InterpretIntentCommandResult = CommandResult<{
  readonly interpretationId: string;
  readonly constraints: readonly UserConstraint[];
  readonly planDrafts: readonly {
    readonly domain: SwiggyDomain;
    readonly title: string;
    readonly intent: string;
    readonly constraintIds: readonly string[];
  }[];
}>;

export type CreatePlanCommandInput = CommandInputBase & {
  readonly planId: string;
  readonly domain: SwiggyDomain;
  readonly title: string;
  readonly intent: string;
  readonly constraints: readonly UserConstraint[];
};
export type CreatePlanCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly plan: SwiggyPlan;
}>;

export type RemovePlanCommandInput = CommandInputBase & {
  readonly planId: string;
};
export type RemovePlanCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly removedPlanId: string;
}>;

export type SearchCommandInput = CommandInputBase & {
  readonly planId: string;
  readonly query: string;
};
export type SearchCommandResult = CommandResult<{
  readonly plan: SwiggyPlan;
  readonly candidates: readonly ProviderCandidate[];
}>;

export type SelectCandidateCommandInput = CommandInputBase & {
  readonly planId: string;
  readonly candidateId: string;
};
export type SelectCandidateCommandResult = CommandResult<{
  readonly plan: SwiggyPlan;
  readonly candidate: ProviderCandidate;
}>;

/** Cart mutation: both idempotency and optimistic cart concurrency are mandatory. */
export type ConfigureItemCommandInput = CommandInputBase & {
  readonly planId: string;
  readonly cartItemId: string;
  readonly configuration: readonly {
    readonly optionId: string;
    readonly valueId: string;
  }[];
  readonly expectedDigest: string;
};
export type ConfigureItemCommandResult = CommandResult<{
  readonly plan: SwiggyPlan;
  readonly cart: ProviderCartSnapshot;
  readonly configuredItem: ProviderCartItem;
}>;

export type CartMutation =
  | {
    readonly kind: 'add';
    readonly providerReferences: ProviderReferenceSet;
    readonly quantity: number;
  }
  | {
    readonly kind: 'set_quantity';
    readonly cartItemId: string;
    readonly quantity: number;
  }
  | {
    readonly kind: 'remove';
    readonly cartItemId: string;
  };

/** Cart mutation: both idempotency and optimistic cart concurrency are mandatory. */
export type UpdateCartCommandInput = CommandInputBase & {
  readonly planId: string;
  readonly expectedDigest: string;
  readonly mutation: CartMutation;
};
export type UpdateCartCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly plan: SwiggyPlan;
  readonly cart: ProviderCartSnapshot;
  readonly existingCart: ExistingCartReconciliationState;
}>;

export type RefreshCartCommandInput = CommandInputBase & {
  readonly planId: string;
};
export type RefreshCartCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly plan: SwiggyPlan;
  readonly cart: ProviderCartSnapshot;
  readonly existingCart: ExistingCartReconciliationState;
}>;

export type ResolveExistingCartCommandInput = CommandInputBase & {
  readonly planId: string;
  /**
   * adopt accepts the provider cart identified by expectedDigest.
   * replace explicitly clears/rebuilds provider state; it is never implicit.
   */
  readonly resolution: 'adopt' | 'replace';
  /** Digest of the provider cart the user reviewed before resolving. */
  readonly expectedDigest: string;
};
export type ResolveExistingCartCommandResult = CommandResult<{
  readonly plan: SwiggyPlan;
  readonly existingCart: ExistingCartReconciliationState;
  readonly cart: ProviderCartSnapshot | null;
  readonly digest: string | null;
}>;

export type PrepareConfirmationCommandInput = CommandInputBase & {
  readonly planId: string;
  readonly expectedDigest: string;
};
export type PrepareConfirmationCommandResult = CommandResult<{
  readonly experience: SwiggyVibeExperience;
  readonly plan: SwiggyPlan;
  readonly preview: ConfirmationPreview;
}>;

export const SWIGGY_VIBE_COMMANDS = [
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
] as const;
export type SwiggyCommandName = (typeof SWIGGY_VIBE_COMMANDS)[number];

/** Type-level registry consumed by infrastructure and Vibe lanes. */
export type SwiggyCommandContract = {
  readonly connect: { readonly input: ConnectCommandInput; readonly result: ConnectCommandResult };
  readonly disconnect: { readonly input: DisconnectCommandInput; readonly result: DisconnectCommandResult };
  readonly selectAddress: { readonly input: SelectAddressCommandInput; readonly result: SelectAddressCommandResult };
  readonly interpretIntent: { readonly input: InterpretIntentCommandInput; readonly result: InterpretIntentCommandResult };
  readonly createPlan: { readonly input: CreatePlanCommandInput; readonly result: CreatePlanCommandResult };
  readonly removePlan: { readonly input: RemovePlanCommandInput; readonly result: RemovePlanCommandResult };
  readonly search: { readonly input: SearchCommandInput; readonly result: SearchCommandResult };
  readonly selectCandidate: { readonly input: SelectCandidateCommandInput; readonly result: SelectCandidateCommandResult };
  readonly configureItem: { readonly input: ConfigureItemCommandInput; readonly result: ConfigureItemCommandResult };
  readonly updateCart: { readonly input: UpdateCartCommandInput; readonly result: UpdateCartCommandResult };
  readonly refreshCart: { readonly input: RefreshCartCommandInput; readonly result: RefreshCartCommandResult };
  readonly resolveExistingCart: { readonly input: ResolveExistingCartCommandInput; readonly result: ResolveExistingCartCommandResult };
  readonly prepareConfirmation: { readonly input: PrepareConfirmationCommandInput; readonly result: PrepareConfirmationCommandResult };
};
