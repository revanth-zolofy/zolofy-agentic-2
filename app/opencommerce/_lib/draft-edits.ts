/* ------------------------------------------------------------------ */
/*  Structural edits to an authoring document that touch more than one  */
/*  place at once.                                                      */
/*                                                                     */
/*  Most Merchant Lab edits are local: change a label, change a price,  */
/*  toggle an item active. A few are not, because the thing being       */
/*  edited is an IDENTIFIER that other parts of the document point at.  */
/*  Those edits have to move every reference with them, or they leave   */
/*  the document referring to something that no longer exists -- which  */
/*  compiles to nothing and blocks both Test Resolution and Publish     */
/*  with an error the merchant cannot clear from the editor.            */
/*                                                                     */
/*  Kept here, pure and separate from the React component, so the       */
/*  reference-following is testable on its own.                         */
/* ------------------------------------------------------------------ */

import type { DraftOfferingItem, DraftPricingRule, MerchantLabDraftDocument } from './draft-schema';
import { offeringValuePointer } from './draft-provenance';

/**
 * Everything in an authoring document that addresses an offering field by
 * key. Kept as one list so a reader can see the whole blast radius of a
 * rename in one place:
 *
 *   - `offerings.types[].fields[].key`      the declaration itself
 *   - `offerings.types[].list_columns[]`    which fields the list shows
 *   - `offerings.items[].values{}`          the authored values, keyed by it
 *   - `pricing[].base_field`                the amount a rule multiplies
 *   - `rules[].field`                       the value a filter compares
 *   - `provenance{}` pointer keys           which value needs review
 */
export type FieldRenameOutcome =
  | { readonly ok: true; readonly document: MerchantLabDraftDocument }
  | { readonly ok: false; readonly reason: 'blank' | 'duplicate' | 'unknown_field' };

/**
 * Rename one offering field's key, moving every reference to it.
 *
 * Refused, rather than applied partially, when the new key is blank or
 * already used by another field on the same type. Merging two fields would
 * silently destroy whichever value lost, and a type with duplicate field
 * keys is not a valid contract in the first place -- so there is no
 * outcome here worth reaching by force.
 *
 * Provenance moves with the value on purpose: an imported price that still
 * needs merchant review must not shed that mark just because the field it
 * lives under was renamed.
 */
export function renameOfferingField(
  document: MerchantLabDraftDocument,
  typeKey: string,
  fromKey: string,
  toKey: string,
): FieldRenameOutcome {
  if (toKey.trim() === '') return { ok: false, reason: 'blank' };

  const target = document.offerings.types.find((type) => type.key === typeKey);
  if (target === undefined || !target.fields.some((field) => field.key === fromKey)) {
    return { ok: false, reason: 'unknown_field' };
  }
  if (toKey === fromKey) return { ok: true, document };
  if (target.fields.some((field) => field.key !== fromKey && field.key === toKey)) {
    return { ok: false, reason: 'duplicate' };
  }

  /* Rebuilt in place rather than delete-then-append, so a rename does not
   * reshuffle the order the merchant sees their values in. */
  const renameValueKey = (values: DraftOfferingItem['values']): DraftOfferingItem['values'] => (
    Object.prototype.hasOwnProperty.call(values, fromKey)
      ? Object.fromEntries(
          Object.entries(values).map(([key, value]) => [key === fromKey ? toKey : key, value]),
        )
      : values
  );

  const itemIdsOfType = new Set(
    document.offerings.items.filter((item) => item.type === typeKey).map((item) => item.id),
  );
  const movedPointers = new Map(
    [...itemIdsOfType].map((itemId) => [
      offeringValuePointer(itemId, fromKey),
      offeringValuePointer(itemId, toKey),
    ]),
  );

  const provenance = document.provenance === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(document.provenance).map(([pointer, entry]) =>
          [movedPointers.get(pointer) ?? pointer, entry]),
      );

  return {
    ok: true,
    document: {
      ...document,
      offerings: {
        types: document.offerings.types.map((type) => (type.key === typeKey
          ? {
              ...type,
              fields: type.fields.map((field) => (field.key === fromKey ? { ...field, key: toKey } : field)),
              list_columns: type.list_columns.map((column) => (column === fromKey ? toKey : column)),
            }
          : type)),
        items: document.offerings.items.map((item) => (item.type === typeKey
          ? { ...item, values: renameValueKey(item.values) }
          : item)),
      },
      pricing: document.pricing.map((rule) => (
        rule.offering_type === typeKey && rule.base_field === fromKey
          ? { ...rule, base_field: toKey }
          : rule)),
      rules: document.rules.map((rule) => (
        rule.offering_type === typeKey && rule.field === fromKey
          ? { ...rule, field: toKey }
          : rule)),
      ...(provenance === undefined ? {} : { provenance }),
    },
  };
}


/* ------------------------------------------------------------------ */
/*  Deleting an offering type.                                          */
/* ------------------------------------------------------------------ */

/**
 * How a pricing rule reads to a merchant: the base amount, then everything
 * multiplied into it. Shared with the pricing editor so a rule is described
 * the same way wherever it is named.
 */
export function pricingFormula(rule: DraftPricingRule): string {
  const parts = [rule.base_field, ...(rule.quantity_inputs ?? [])];
  let formula = parts.join(' × ');
  if (rule.factor !== undefined) formula += ` × ${rule.factor}`;
  return formula;
}

/** Where a reference to an offering type lives. */
export type OfferingTypeReferenceKind = 'offering' | 'relation' | 'pricing' | 'rule';

export type OfferingTypeReference = {
  readonly kind: OfferingTypeReferenceKind;
  /** Identity of the thing doing the referencing: an item id, another
   *  type's key, a pricing rule id, or a rule id. */
  readonly id: string;
  /** One merchant-facing line, e.g. `Pricing: base_rate x nights`. */
  readonly label: string;
};

/**
 * Everything in the authoring document that addresses this offering type.
 *
 * FOUR surfaces, and they are the same four Core validates as
 * `UNKNOWN_REFERENCE` against a type key -- so a type this reports as
 * unreferenced is a type whose removal cannot produce a dangling pointer:
 *
 *   - `offerings.items[].type`                  offerings OF the type
 *   - `offerings.types[].relation.target_type`  another type linking TO it
 *   - `pricing[].offering_type`                 a rule that prices it
 *   - `rules[].offering_type`                   a constraint on it
 *
 * Reported rather than repaired. Which of these should survive the type is
 * a commercial decision -- a pricing rule is how this merchant charges, and
 * a constraint is a promise they have made about what they will sell. None
 * of it is bookkeeping this editor may quietly discard.
 */
export function offeringTypeReferences(
  document: MerchantLabDraftDocument,
  typeKey: string,
): readonly OfferingTypeReference[] {
  const named = (item: { readonly id: string; readonly values: DraftOfferingItem['values'] }): string => {
    const name = item.values.name;
    return typeof name === 'string' && name.trim() !== '' ? name : item.id;
  };

  const offerings = document.offerings.items
    .filter((item) => item.type === typeKey)
    .map((item): OfferingTypeReference => ({
      kind: 'offering', id: item.id, label: `Offering: ${named(item)}`,
    }));

  const relations = document.offerings.types
    .filter((type) => type.key !== typeKey && type.relation?.target_type === typeKey)
    .map((type): OfferingTypeReference => ({
      kind: 'relation',
      id: type.key,
      label: `Offering type: ${type.label} (linked by ${type.relation?.field_key ?? 'relation'})`,
    }));

  const pricing = document.pricing
    .filter((rule) => rule.offering_type === typeKey)
    .map((rule): OfferingTypeReference => ({
      kind: 'pricing', id: rule.id, label: `Pricing: ${pricingFormula(rule)}`,
    }));

  const rules = document.rules
    .filter((rule) => rule.offering_type === typeKey)
    .map((rule): OfferingTypeReference => ({
      kind: 'rule',
      id: rule.id,
      label: rule.field === undefined
        ? `Rule: ${rule.type}`
        : `Rule: ${rule.type} (${rule.field} ${rule.op ?? ''} ${rule.input ?? String(rule.value ?? '')})`.replace(/\s+/g, ' ').trim(),
    }));

  return [...offerings, ...relations, ...pricing, ...rules];
}

export type TypeRemovalOutcome =
  | { readonly ok: true; readonly document: MerchantLabDraftDocument }
  | { readonly ok: false; readonly reason: 'unknown_type' }
  | {
      readonly ok: false;
      readonly reason: 'referenced';
      readonly references: readonly OfferingTypeReference[];
      /** Ready to show, already naming the type and listing every blocker. */
      readonly message: string;
    };

/**
 * Remove an offering type, but only when nothing points at it.
 *
 * BLOCKS RATHER THAN CASCADES, deliberately. Deleting a type that a pricing
 * rule or a constraint still references would either strand that rule --
 * the failure that put `rule_9cgzyf -> type_8zcq18` into a live draft and
 * made it permanently uncompilable -- or silently delete commercial logic
 * the merchant never asked to lose. A price and a constraint are the
 * merchant's own commercial decisions; an editor may refuse to destroy
 * them, but it may not decide to.
 *
 * So the merchant is told exactly what is in the way and repoints or
 * removes it themselves. Deletion succeeds only once nothing refers to the
 * type, at which point it is a genuinely inert declaration.
 */
export function removeOfferingType(
  document: MerchantLabDraftDocument,
  typeKey: string,
): TypeRemovalOutcome {
  const target = document.offerings.types.find((type) => type.key === typeKey);
  if (target === undefined) return { ok: false, reason: 'unknown_type' };

  const references = offeringTypeReferences(document, typeKey);
  if (references.length > 0) {
    return {
      ok: false,
      reason: 'referenced',
      references,
      message: blockedRemovalMessage(target.label, references),
    };
  }

  /* Nothing references it, so this removes a declaration and nothing else.
   * No item to orphan, no provenance pointer to move, no rule to rewrite. */
  return {
    ok: true,
    document: {
      ...document,
      offerings: {
        ...document.offerings,
        types: document.offerings.types.filter((type) => type.key !== typeKey),
      },
    },
  };
}

export function blockedRemovalMessage(
  typeLabel: string,
  references: readonly OfferingTypeReference[],
): string {
  return [
    `${typeLabel} cannot be deleted because it is used by:`,
    ...references.map((reference) => `• ${reference.label}`),
    '',
    'Remove or repoint these references first.',
  ].join('\n');
}
