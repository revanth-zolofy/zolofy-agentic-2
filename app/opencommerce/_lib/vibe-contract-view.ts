/* ------------------------------------------------------------------ */
/*  What the conversation model is allowed to know about a merchant.    */
/*                                                                     */
/*  This is the AI boundary made structural rather than merely stated.  */
/*  The descriptor built here contains the merchant's INPUT VOCABULARY  */
/*  — which questions exist, which answers are legal, what each option  */
/*  is called — and deliberately contains NO MONEY AT ALL.              */
/*                                                                     */
/*  The model therefore cannot quote a price, discount one, or total a  */
/*  stay even if it tried: it has never been shown a number. Every      */
/*  figure the buyer ever sees comes back from `resolve()` against the  */
/*  published contract. "The model may not calculate final price" stops */
/*  being a rule someone has to remember to enforce and becomes a fact  */
/*  about the data it holds.                                           */
/*                                                                     */
/*  Fully generic. Nothing here knows what any merchant sells.          */
/*  Human-readable option labels are DERIVED from the contract's own    */
/*  rules: a select input bound to offerings by a `filter_offerings eq` */
/*  rule takes its labels from those offerings' names, and a boolean    */
/*  input bound by `enable_when` takes its description from the         */
/*  offering type it gates. A merchant selling anything else gets the   */
/*  same treatment from the same code.                                  */
/* ------------------------------------------------------------------ */

import type {
  CommerceContractV0,
  InputDefinition,
  OfferingItem,
} from '../../../packages/opencommerce-core/src/index';
import { emptyMerchantProfile, type MerchantProfileDocument } from './merchant-profile';

export type VibeMedia = {
  readonly image_url?: string;
  readonly gallery?: readonly string[];
};

export type VibeOption = {
  readonly value: string;
  /** Merchant's display name for this option, when derivable. */
  readonly label: string;
  readonly description?: string;
  /** The offering this option selects, when it maps to one. The KEY into
   *  `offering_media` -- not the media itself, which never travels inside
   *  the input vocabulary. */
  readonly offering_id?: string;
};

export type VibeInputView = {
  readonly key: string;
  readonly label: string;
  readonly type: InputDefinition['type'];
  readonly required: boolean;
  readonly prompt?: string;
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly VibeOption[];
  /** For a boolean input that gates an offering type, what it turns on. */
  readonly enables?: {
    readonly label: string;
    readonly description?: string;
    readonly offering_id?: string;
  };
};

export type VibeContractView = {
  readonly merchant_id: string;
  /* ── presentation, from the Business Profile ──────────────────────────
   *
   * Every field in this group comes from the merchant's own profile record
   * and nowhere else. There is no default name, no default image and no
   * fallback merchant: a business that has filled nothing in gets its own
   * slug and a typographic identity, never someone else's branding.
   */
  readonly merchant_name: string;
  readonly location?: string;
  readonly description?: string;
  readonly website_url?: string;
  readonly logo_image?: string;
  readonly cover_image?: string;
  readonly accent_color?: string;
  /* ── merchant media, keyed by offering id ─────────────────────────────
   *
   * DELIBERATELY A TOP-LEVEL MAP RATHER THAN A FIELD ON EACH OPTION.
   *
   * `systemPrompt` serialises `view.inputs` and `view.policies` into the
   * model's context and nothing else. Keeping media out of `inputs` is
   * therefore what makes "the model cannot choose an image" a fact about
   * the data it holds rather than an instruction it is asked to follow --
   * the same move the price-free projection already makes for money.
   *
   * The buyer surface looks media up by the offering id the RESOLVER
   * chose, so what is shown follows the merchant's own configuration and
   * the deterministic result, never the conversation.
   */
  readonly offering_media: Readonly<Record<string, VibeMedia>>;
  readonly inputs: readonly VibeInputView[];
  readonly policies: readonly { readonly title: string; readonly body: string }[];
  /** Offering type key -> the merchant's singular label, so a refusal can
   *  say "No Villa matches" instead of quoting an internal type key. Names
   *  only; no prices, and no constraint detail Core does not expose. */
  readonly offering_labels: Readonly<Record<string, string>>;
};

function stringField(item: OfferingItem, key: string): string | undefined {
  const value = item.values[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Options for a select input, labelled from the offerings it selects
 * between.
 *
 * Finds the `filter_offerings <type> <field> eq input <key>` rule that binds
 * this input to an offering type, then matches each declared option value
 * against that field. An option with no matching offering keeps its raw
 * value as its label rather than being dropped — the contract declared it,
 * so the model should still be able to accept it.
 */
function optionsFor(
  contract: CommerceContractV0,
  input: InputDefinition,
): readonly VibeOption[] {
  const declared = input.options ?? [];
  const binding = contract.rules.find(
    (rule) => rule.type === 'filter_offerings' && rule.op === 'eq' && rule.input === input.key,
  );
  if (binding === undefined || binding.field === undefined) {
    return declared.map((value) => ({ value, label: value }));
  }
  const items = contract.offerings.items.filter(
    (item) => item.type === binding.offering_type && item.active,
  );
  return declared.map((value) => {
    const match = items.find((item) => item.values[binding.field as string] === value);
    if (match === undefined) return { value, label: value };
    return {
      value,
      label: stringField(match, 'name') ?? value,
      ...(stringField(match, 'summary') === undefined
        ? {}
        : { description: stringField(match, 'summary') }),
      offering_id: match.id,
    };
  });
}

/**
 * Merchant media, keyed by offering id, restricted to offerings this
 * contract actually declares.
 *
 * The filter is not tidiness. A profile accumulates media for offerings
 * that have since been deleted or deactivated, and this projection is
 * public -- emitting an entry for an offering the published contract no
 * longer contains would publish an asset URL for something the merchant
 * has stopped selling.
 *
 * Keyed by the item's OWN id, because position and name both change as a
 * merchant edits and the id does not: renaming an offering, repricing it,
 * or moving it above another never drags its photo onto a different one.
 */
function mediaFor(
  contract: CommerceContractV0,
  profile: MerchantProfileDocument,
): Readonly<Record<string, VibeMedia>> {
  const media: Record<string, VibeMedia> = {};
  for (const item of contract.offerings.items) {
    if (!item.active) continue;
    const entry = profile.offering_media[item.id];
    if (entry === undefined) continue;
    if (entry.image_url === undefined && (entry.gallery ?? []).length === 0) continue;
    media[item.id] = {
      ...(entry.image_url === undefined ? {} : { image_url: entry.image_url }),
      ...((entry.gallery ?? []).length === 0 ? {} : { gallery: entry.gallery }),
    };
  }
  return media;
}

/** What a boolean input switches on, named from the offering type it gates. */
function enablesFor(
  contract: CommerceContractV0,
  input: InputDefinition,
): VibeInputView['enables'] {
  const gate = contract.rules.find(
    (rule) => rule.type === 'enable_when' && rule.input === input.key,
  );
  if (gate === undefined) return undefined;
  const item = contract.offerings.items.find(
    (candidate) => candidate.type === gate.offering_type && candidate.active,
  );
  const type = contract.offerings.types.find((candidate) => candidate.key === gate.offering_type);
  const label = (item === undefined ? undefined : stringField(item, 'name'))
    ?? type?.label_singular
    ?? gate.offering_type;
  const description = item === undefined ? undefined : stringField(item, 'summary');
  return {
    label,
    ...(description === undefined ? {} : { description }),
    ...(item === undefined ? {} : { offering_id: item.id }),
  };
}

/**
 * Project a published contract, plus the merchant's Business Profile, onto
 * what the buyer surface and the conversation model may see.
 *
 * TWO SOURCES, TWO JOBS, AND THE SPLIT IS THE POINT:
 *
 *   - the Contract decides what exists, what may be asked and which answers
 *     are legal. It is hashed, published and immutable.
 *   - the profile decides what all of that is CALLED and what it looks
 *     like. It is mutable and hashless, and nothing in it can add an
 *     option, remove one, or move a price.
 *
 * Money never enters this projection from either side.
 *
 * `profile` is optional so a caller holding only a contract still gets a
 * coherent — if unbranded — view: an empty profile, never another
 * merchant's identity.
 */
export function vibeContractView(
  contract: CommerceContractV0,
  profile: MerchantProfileDocument = emptyMerchantProfile(),
): VibeContractView {
  return {
    merchant_id: contract.merchant_id,
    merchant_name: profile.display_name ?? contract.merchant_id,
    ...(profile.location === undefined ? {} : { location: profile.location }),
    ...(profile.description === undefined ? {} : { description: profile.description }),
    ...(profile.website_url === undefined ? {} : { website_url: profile.website_url }),
    ...(profile.logo_image_url === undefined ? {} : { logo_image: profile.logo_image_url }),
    ...(profile.cover_image_url === undefined ? {} : { cover_image: profile.cover_image_url }),
    ...(profile.accent_color === undefined ? {} : { accent_color: profile.accent_color }),
    offering_media: mediaFor(contract, profile),
    inputs: contract.inputs.map((input): VibeInputView => ({
      key: input.key,
      label: input.label,
      type: input.type,
      required: input.required === true,
      ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
      ...(input.min === undefined ? {} : { min: input.min }),
      ...(input.max === undefined ? {} : { max: input.max }),
      ...(input.type === 'select' ? { options: optionsFor(contract, input) } : {}),
      ...(input.type === 'boolean'
        ? (() => {
            const enables = enablesFor(contract, input);
            return enables === undefined ? {} : { enables };
          })()
        : {}),
    })),
    policies: contract.policies.map((policy) => ({ title: policy.title, body: policy.body })),
    offering_labels: Object.fromEntries(
      contract.offerings.types.map((type) => [type.key, type.label_singular]),
    ),
  };
}

/* ── validating what the model proposes ─────────────────────────────── */

export type CandidateOutcome = {
  readonly accepted: Readonly<Record<string, string | number | boolean>>;
  readonly rejected: readonly { readonly key: string; readonly reason: string }[];
};

/**
 * Validate a candidate requirement patch against the contract.
 *
 * The model proposes; this decides. An unknown key, a wrong type, an
 * out-of-range integer or an undeclared select option is REJECTED and never
 * reaches commercial state — it is returned so the surface can say what was
 * ignored rather than silently dropping the buyer's request.
 *
 * This runs on the server against the published contract, on every turn,
 * over the whole merged requirement set — so a client that edits its own
 * state and posts it back gains nothing.
 */
export function validateCandidates(
  contract: CommerceContractV0,
  candidate: Readonly<Record<string, unknown>>,
): CandidateOutcome {
  const byKey = new Map(contract.inputs.map((input) => [input.key, input]));
  const accepted: Record<string, string | number | boolean> = {};
  const rejected: { key: string; reason: string }[] = [];

  for (const [key, value] of Object.entries(candidate)) {
    const definition = byKey.get(key);
    if (definition === undefined) {
      rejected.push({ key, reason: 'This merchant does not define that.' });
      continue;
    }
    if (value === null || value === undefined || value === '') continue; // clearing is not a claim

    switch (definition.type) {
      case 'integer': {
        if (typeof value !== 'number' || !Number.isInteger(value)) {
          rejected.push({ key, reason: `${definition.label} must be a whole number.` });
          continue;
        }
        if (definition.min !== undefined && value < definition.min) {
          rejected.push({ key, reason: `${definition.label} must be at least ${definition.min}.` });
          continue;
        }
        if (definition.max !== undefined && value > definition.max) {
          rejected.push({ key, reason: `${definition.label} cannot be more than ${definition.max}.` });
          continue;
        }
        accepted[key] = value;
        continue;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          rejected.push({ key, reason: `${definition.label} must be yes or no.` });
          continue;
        }
        accepted[key] = value;
        continue;
      }
      case 'select': {
        if (typeof value !== 'string' || !(definition.options ?? []).includes(value)) {
          rejected.push({ key, reason: `${definition.label} is not something this merchant offers.` });
          continue;
        }
        accepted[key] = value;
        continue;
      }
      case 'text': {
        if (typeof value !== 'string') {
          rejected.push({ key, reason: `${definition.label} must be text.` });
          continue;
        }
        accepted[key] = value.slice(0, 400);
        continue;
      }
      default:
        rejected.push({ key, reason: 'Unsupported input type.' });
    }
  }

  return { accepted, rejected };
}
