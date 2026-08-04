/**
 * Merchant edits, as structured field-level diffs.
 *
 * Two invariants hold no matter what a caller asks for:
 *   1. only draft / needs_merchant_review quotes can change at all;
 *   2. the total is always recomputed from the final line items, so a
 *      merchant can never set an inconsistent total — it is derived, never
 *      supplied.
 *
 * Every change is emitted as { path, before, after, reason? } so the audit
 * trail records what actually changed rather than that something did.
 */

import { money, sumMoney } from '../money/index.ts';
import { QuoteMutationError } from './errors.ts';
import { assertEditable } from './lifecycle.ts';
import type { Quote, QuoteDiffEntry, QuoteEdit, QuoteEditOutcome } from './types.ts';
import type { LineItem } from '../resolver/types.ts';

export function applyQuoteEdits(
  quote: Quote,
  edits: readonly QuoteEdit[],
): QuoteEditOutcome {
  assertEditable(quote);

  const diff: QuoteDiffEntry[] = [];
  let lineItems: LineItem[] = [...quote.line_items];

  for (const edit of edits) {
    const index = lineItems.findIndex((line) => line.line_id === edit.line_id);
    if (index === -1) {
      throw new QuoteMutationError(
        'UNKNOWN_LINE_ITEM',
        `Quote has no line item "${edit.line_id}"`,
        quote.status,
      );
    }
    const existing = lineItems[index];
    if (existing === undefined) continue;

    if (edit.type === 'set_line_item_amount') {
      // `money()` enforces integer minor units and the amount ceiling.
      const next = money(quote.currency, edit.amount_minor);
      if (next.amount_minor === existing.amount.amount_minor) continue;

      diff.push({
        path: `/line_items/${index}/amount/amount_minor`,
        before: existing.amount.amount_minor,
        after: next.amount_minor,
        ...(edit.reason === undefined ? {} : { reason: edit.reason }),
      });
      lineItems[index] = { ...existing, amount: next };
      continue;
    }

    // remove_line_item
    diff.push({
      path: `/line_items/${index}`,
      before: { line_id: existing.line_id, amount_minor: existing.amount.amount_minor },
      after: null,
      ...(edit.reason === undefined ? {} : { reason: edit.reason }),
    });
    lineItems = lineItems.filter((_, position) => position !== index);
  }

  if (lineItems.length === 0) {
    throw new QuoteMutationError(
      'EMPTY_QUOTE',
      'A quote must retain at least one line item',
      quote.status,
    );
  }

  // The total is derived. It is never an editable field.
  const total = sumMoney(quote.currency, lineItems.map((line) => line.amount));
  if (total.amount_minor !== quote.total.amount_minor) {
    diff.push({
      path: '/total/amount_minor',
      before: quote.total.amount_minor,
      after: total.amount_minor,
    });
  }

  const next: Quote = Object.freeze({
    ...quote,
    line_items: Object.freeze(lineItems),
    total,
  });

  return { quote: next, diff };
}

/** Convenience guard for callers that only want to know, not to try. */
export function canEdit(quote: Quote): boolean {
  try {
    assertEditable(quote);
    return true;
  } catch {
    return false;
  }
}
