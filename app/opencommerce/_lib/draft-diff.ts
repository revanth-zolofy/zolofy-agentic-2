/* ------------------------------------------------------------------ */
/*  Cheap change awareness for the Merchant Lab draft editor.          */
/*                                                                     */
/*  Deliberately not a real diff engine: it compares each top-level     */
/*  section of the document by its JSON text, and where a section is    */
/*  an array, additionally reports how many entries were added or       */
/*  removed by length alone. That is enough to show "+ variable added"  */
/*  or "~ pricing changed" without walking two arbitrary trees looking   */
/*  for a minimal edit script.                                          */
/* ------------------------------------------------------------------ */

import type { MerchantLabDraftDocument } from './draft-schema';

export type DraftChangeNote = {
  readonly section: string;
  readonly note: string;
};

const SECTION_LABEL: Record<string, string> = {
  offerings: 'Offerings',
  inputs: 'Variables',
  pricing: 'Pricing',
  rules: 'Rules',
  policies: 'Policies',
  tax_treatment: 'Tax treatment',
  metadata: 'Metadata',
  currency: 'Currency',
  // Confirming an imported value changes only who vouches for it, never the
  // commerce — but it IS an unsaved change, so it has to be reportable or
  // the editor would sit dirty with nothing to show for it.
  provenance: 'Review',
  imported_structure: 'Review',
};

function arrayAt(document: MerchantLabDraftDocument, key: string): readonly unknown[] | null {
  if (key === 'offerings') return document.offerings.items;
  const value = (document as unknown as Record<string, unknown>)[key];
  return Array.isArray(value) ? value : null;
}

/**
 * One note per top-level section whose JSON text changed. Array sections
 * additionally say how many entries were added or removed, which is the
 * one comparison length alone can answer honestly.
 */
export function summarizeDraftChanges(
  baseline: MerchantLabDraftDocument,
  current: MerchantLabDraftDocument,
): readonly DraftChangeNote[] {
  const notes: DraftChangeNote[] = [];
  const keys = Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[];

  for (const key of keys) {
    if (key === 'contract_id') continue;
    const before = JSON.stringify((baseline as unknown as Record<string, unknown>)[key]);
    const after = JSON.stringify((current as unknown as Record<string, unknown>)[key]);
    if (before === after) continue;

    const beforeArray = arrayAt(baseline, key);
    const afterArray = arrayAt(current, key);
    if (beforeArray !== null && afterArray !== null) {
      const delta = afterArray.length - beforeArray.length;
      const label = SECTION_LABEL[key];
      if (delta > 0) {
        notes.push({ section: label, note: `+ ${delta} added` });
      } else if (delta < 0) {
        notes.push({ section: label, note: `- ${Math.abs(delta)} removed` });
      } else {
        notes.push({ section: label, note: '~ changed' });
      }
      continue;
    }
    notes.push({ section: SECTION_LABEL[key], note: '~ changed' });
  }

  return notes;
}

export function isDraftDirty(baseline: MerchantLabDraftDocument, current: MerchantLabDraftDocument): boolean {
  return JSON.stringify(baseline) !== JSON.stringify(current);
}
