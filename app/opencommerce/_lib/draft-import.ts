/* ------------------------------------------------------------------ */
/*  Legacy/imported commerce  ->  Merchant Lab authoring document.      */
/*                                                                     */
/*  This introduces NO new mapping rules and NO third schema. It is a   */
/*  composition of the two mappers this repo already has and already    */
/*  tests:                                                             */
/*                                                                     */
/*    legacy CommerceContract                                          */
/*      --toCommerceContractV0-->      CommerceContractV0              */
/*      --bootstrapDraftDocumentFromPublished-->  draft document       */
/*                                                                     */
/*  The first leg is the strict PR4 adapter: it is the only thing in    */
/*  the codebase that knows how a legacy PilotFlow (variables, slots,   */
/*  filters, slot pricing) becomes Core inputs/pricing/rules, and it    */
/*  refuses — loudly, with a JSON pointer — anything it cannot          */
/*  represent exactly rather than approximating it. The second leg is   */
/*  the same lossless field copy that already bootstraps a draft from a */
/*  published contract, including the minor->major money conversion.    */
/*                                                                     */
/*  Reusing both is the whole point: a website import and a publish now */
/*  agree about what an offering, an input and a pricing rule mean,     */
/*  because they are computed by the same code.                         */
/*                                                                     */
/*  NOTE ON AUTHORITY. The V0 produced mid-way carries per-field trust  */
/*  annotations ('extracted' for unreviewed imported values). The       */
/*  authoring document has nowhere to put them, and the draft compiler  */
/*  deliberately publishes with `trust: []` because a Merchant-         */
/*  Lab-authored value is merchant-authored by definition. So an import */
/*  arrives in the Lab as ordinary editable content, and the merchant's */
/*  review IS the review — which is why the Lab shows a standing        */
/*  "imported, review before publishing" notice for these drafts,       */
/*  keyed off the `legacy_source` metadata the adapter already writes.  */
/* ------------------------------------------------------------------ */

import type { CommerceContractV0 } from '../../../packages/opencommerce-core/src/index';
import { toCommerceContractV0 } from './core-adapter';
import { SYSTEM_QUOTE_TTL_SECONDS } from './draft-compiler';
import {
  bootstrapDraftDocumentFromPublished,
  type DraftValueProvenance,
  type DraftValueSource,
  type MerchantLabDraftDocument,
} from './draft-schema';
import { offeringValuePointer } from './draft-provenance';
import type { CommerceContract, PilotFlow } from './types';

/** The flows a legacy contract could be imported under. Core identity is
 *  one contract per merchant + flow, so an import must name exactly one;
 *  the adapter refuses to guess and so does the UI. */
export function importableFlows(contract: CommerceContract): readonly PilotFlow[] {
  return contract.merchant.flows ?? [];
}

/** True when this draft's content came from a website/curated import
 *  rather than being typed by the merchant. Read from the metadata the
 *  legacy adapter already writes — no extra field, no extra schema. */
export function isImportedDocument(document: MerchantLabDraftDocument): boolean {
  const source = document.metadata.legacy_source;
  return source === 'website_import' || source === 'curated_import';
}

/** A freshly bootstrapped draft that nobody has authored into yet. Used to
 *  decide whether populating it from an import would overwrite real work. */
export function isEmptyDocument(document: MerchantLabDraftDocument): boolean {
  return (
    document.offerings.types.length === 0 &&
    document.offerings.items.length === 0 &&
    document.inputs.length === 0 &&
    document.pricing.length === 0 &&
    document.rules.length === 0 &&
    document.policies.length === 0
  );
}

export type DraftImportOptions = {
  /** Which buyer flow to import. Required: never inferred. */
  readonly flowKey: string;
  /** The contract_id of the draft row this document will be saved into.
   *  The adapter derives its own `oc:<merchant>:<flow>` identity, but the
   *  draft row's contract_id is what publication uses to compute the next
   *  version, so the document must agree with the row it lives in or the
   *  two would diverge at publish time. */
  readonly contractId: string;
};

export type DraftImport = {
  readonly document: MerchantLabDraftDocument;
  /** Slots whose legacy `keywordBoost` ranking hint was dropped. Never
   *  empty silently — the caller is expected to tell the merchant. */
  readonly droppedKeywordRanking: readonly string[];
};

/**
 * Drop `keywordBoost` from the flow being imported, reporting every slot
 * it was removed from.
 *
 * This is the ONE legacy affordance this module removes rather than
 * refusing, and it is removed on principle, not for convenience.
 * `keywordBoost` ranks candidate offerings by how many words of the
 * buyer's free text appear in an offering's name — it lets the buyer's
 * phrasing decide which offering wins. Core has no equivalent by design:
 * its `selection` is `sole_match` or `lowest_amount`, both deterministic
 * and both merchant-declared. Carrying the hint across would mean
 * inventing a Core semantic that does not exist; keeping it and failing
 * would mean no template-generated import could ever be authored.
 *
 * Removing it is strictly conservative: selection falls back to the
 * template's own explicit `prefer` (lowest price), which the adapter maps
 * exactly or rejects loudly. Nothing is approximated, and the merchant is
 * told what changed before they publish anything.
 */
function withoutKeywordRanking(
  contract: CommerceContract,
  flowKey: string,
): { readonly contract: CommerceContract; readonly dropped: readonly string[] } {
  const dropped: string[] = [];
  const flows = (contract.merchant.flows ?? []).map((flow) => {
    if (flow.key !== flowKey) return flow;
    return {
      ...flow,
      slots: flow.slots.map((slot) => {
        if (slot.keywordBoost !== true) return slot;
        dropped.push(slot.label || slot.key);
        const { keywordBoost: _dropped, ...rest } = slot;
        return rest;
      }),
    };
  });
  if (dropped.length === 0) return { contract, dropped };
  return {
    contract: { ...contract, merchant: { ...contract.merchant, flows } },
    dropped,
  };
}

/**
 * Carry the adapter's per-value trust findings across into authoring
 * provenance.
 *
 * Read from the projected contract's `trust`, not recomputed: the adapter
 * has already decided which values an extractor merely proposed, and it
 * applies rules worth keeping — notably that a curated fixture's
 * pre-labelled "confirmed" is NOT merchant action, and that an offering
 * with a provenance map but a missing entry for one field is treated as
 * extracted rather than being handed authority by omission.
 *
 * Trust paths are index-based (`/offerings/items/0/values/base_rate`);
 * authoring pointers are ID-based, because the editor reorders items. The
 * two are matched here, once, while the compiled array and the authored
 * array are still known to correspond one-to-one.
 */
function authoringProvenance(
  projected: CommerceContractV0,
  source: DraftValueSource,
): Record<string, DraftValueProvenance> {
  const byPath = new Map(projected.trust.map((annotation) => [annotation.path, annotation]));
  const provenance: Record<string, DraftValueProvenance> = {};

  projected.offerings.items.forEach((item, index) => {
    for (const fieldKey of Object.keys(item.values)) {
      const escaped = fieldKey.replace(/~/g, '~0').replace(/\//g, '~1');
      const annotation = byPath.get(`/offerings/items/${index}/values/${escaped}`);
      if (annotation === undefined) continue;
      const captured = annotation.provenance;
      provenance[offeringValuePointer(item.id, fieldKey)] = {
        source,
        // 'rejected' joins 'extracted': either way no merchant currently
        // stands behind the value that is actually in the document.
        status: annotation.state === 'confirmed' || annotation.state === 'edited'
          ? 'merchant_confirmed'
          : 'extracted',
        ...(captured?.source_uri === undefined ? {} : { source_url: captured.source_uri }),
        ...(captured?.source_title === undefined ? {} : { source_title: captured.source_title }),
        ...(captured?.source_excerpt === undefined ? {} : { source_excerpt: captured.source_excerpt }),
        ...(captured?.extracted_at === undefined ? {} : { extracted_at: captured.extracted_at }),
      };
    }
  });

  return provenance;
}

/**
 * Project a legacy contract (a browser-local draft, or the in-memory
 * contract an import pipeline just produced) onto the Merchant Lab
 * authoring document.
 *
 * Throws `CoreAdapterError` when the legacy configuration uses semantics
 * Core cannot express exactly. That is a real answer, not a failure to
 * handle: it means the import cannot be represented without inventing
 * commerce, and the caller must surface it rather than silently dropping
 * the unrepresentable part.
 */
export async function draftDocumentFromLegacyContract(
  contract: CommerceContract,
  options: DraftImportOptions,
): Promise<DraftImport> {
  const prepared = withoutKeywordRanking(contract, options.flowKey);
  const projected = await toCommerceContractV0(prepared.contract, {
    flowKey: options.flowKey,
    quoteTtlSeconds: SYSTEM_QUOTE_TTL_SECONDS,
  });
  const source: DraftValueSource =
    contract.merchant.source === 'curated_import' ? 'curated_import' : 'website_import';
  return {
    document: {
      ...bootstrapDraftDocumentFromPublished(projected),
      contract_id: options.contractId,
      provenance: authoringProvenance(projected, source),
      /* The variables, pricing, rules, policies and currency below were
       * generated from a vertical template, not scraped value-by-value, so
       * no field provenance can describe them. They get their own
       * assertion, unreviewed until the merchant makes it. */
      imported_structure: { source, status: 'extracted' },
    },
    droppedKeywordRanking: prepared.dropped,
  };
}
