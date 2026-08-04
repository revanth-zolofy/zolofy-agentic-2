import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { resolve } from '../src/resolver/resolve.ts';
import { createQuote, DEFAULT_ASSISTED_STATUS } from '../src/quote/factory.ts';
import {
  acceptQuote,
  assertEditable,
  canTransition,
  effectiveQuoteStatus,
  isExpired,
  issueQuote,
  rejectQuote,
  transitionQuote,
} from '../src/quote/lifecycle.ts';
import { applyQuoteEdits, canEdit } from '../src/quote/edit.ts';
import { QuoteMutationError } from '../src/quote/errors.ts';
import { sumMoney } from '../src/money/index.ts';
import type { CommercialResult } from '../src/resolver/types.ts';
import type { Quote, QuoteStatus } from '../src/quote/types.ts';
import { hashedLodgingContract } from './fixtures/synthetic.ts';

/** A fixed instant: 2026-03-01T00:00:00.000Z. */
const NOW = Date.UTC(2026, 2, 1, 0, 0, 0);

async function commercialResult(inputs: Record<string, unknown> = { nights: 3 }): Promise<CommercialResult> {
  const contract = await hashedLodgingContract();
  const result = resolve(contract, inputs);
  if (result.status !== 'resolved') throw new Error(`expected resolved, got ${result.status}`);
  return result.result;
}

async function quote(options: { now?: number; status?: QuoteStatus } = {}): Promise<Quote> {
  const result = await commercialResult();
  return createQuote(result, {
    quoteId: 'qte_test_0001',
    now: options.now ?? NOW,
    ...(options.status === undefined ? {} : { status: options.status }),
  });
}

describe('quote creation', () => {
  it('retains the contract hash that produced it', async () => {
    const contract = await hashedLodgingContract();
    const created = await quote();
    assert.equal(created.contract_hash, contract.contract_hash);
    assert.equal(created.contract_id, contract.contract_id);
    assert.equal(created.contract_version, contract.version);
    assert.match(created.contract_hash, /^sha256:[0-9a-f]{64}$/);
  });

  it('defaults to needs_merchant_review, not an authoritative status', async () => {
    const created = await quote();
    assert.equal(created.status, 'needs_merchant_review');
    assert.equal(DEFAULT_ASSISTED_STATUS, 'needs_merchant_review');
  });

  it('derives timestamps from the injected now only', async () => {
    const created = await quote();
    assert.equal(created.created_at, '2026-03-01T00:00:00.000Z');
    // quote_ttl is 900 seconds in the fixture
    assert.equal(created.expires_at, '2026-03-01T00:15:00.000Z');
  });

  it('is reproducible for the same result, id and now', async () => {
    const result = await commercialResult();
    const first = createQuote(result, { quoteId: 'qte_a', now: NOW });
    const second = createQuote(result, { quoteId: 'qte_a', now: NOW });
    assert.deepEqual(first, second);
  });

  it('carries merchant, inputs, lines and currency', async () => {
    const created = await quote();
    assert.equal(created.merchant_id, 'mrc_synthetic_lodging');
    assert.equal(created.currency, 'USD');
    assert.equal(created.inputs['nights'], 3);
    assert.equal(created.line_items.length, 1);
  });

  it('rejects a missing quote id', async () => {
    const result = await commercialResult();
    assert.throws(() => createQuote(result, { quoteId: '', now: NOW }), (e: unknown) => {
      assert.ok(e instanceof QuoteMutationError);
      assert.equal(e.code, 'INVALID_QUOTE_ID');
      return true;
    });
  });

  it('rejects a non-integer or negative clock', async () => {
    const result = await commercialResult();
    assert.throws(() => createQuote(result, { quoteId: 'q', now: 1.5 }));
    assert.throws(() => createQuote(result, { quoteId: 'q', now: -1 }));
  });

  it('refuses a result whose total is not the sum of its lines', async () => {
    const result = await commercialResult();
    const tampered = { ...result, total: { ...result.total, amount_minor: 1 } };
    assert.throws(() => createQuote(tampered, { quoteId: 'q', now: NOW }), (e: unknown) => {
      assert.ok(e instanceof QuoteMutationError);
      assert.equal(e.code, 'TOTAL_NOT_DERIVED');
      return true;
    });
  });

  it('always satisfies sum(line_items) === total', async () => {
    const created = await quote();
    const summed = sumMoney(created.currency, created.line_items.map((l) => l.amount));
    assert.equal(summed.amount_minor, created.total.amount_minor);
  });
});

describe('mutability', () => {
  it('allows editing a draft', async () => {
    const draft = await quote({ status: 'draft' });
    assert.equal(canEdit(draft), true);
    assert.doesNotThrow(() => assertEditable(draft));
  });

  it('allows editing a quote awaiting merchant review', async () => {
    const review = await quote({ status: 'needs_merchant_review' });
    assert.equal(canEdit(review), true);
  });

  for (const status of ['issued', 'accepted', 'rejected'] as QuoteStatus[]) {
    it(`refuses to edit an ${status} quote`, async () => {
      const frozen = await quote({ status });
      assert.equal(canEdit(frozen), false);
      assert.throws(() => assertEditable(frozen), (e: unknown) => {
        assert.ok(e instanceof QuoteMutationError);
        assert.equal(e.code, 'QUOTE_IMMUTABLE');
        return true;
      });
      assert.throws(() =>
        applyQuoteEdits(frozen, [
          { type: 'set_line_item_amount', line_id: frozen.line_items[0]!.line_id, amount_minor: 1 },
        ]),
      );
    });
  }

  it('returns frozen objects so direct mutation cannot slip through', async () => {
    const created = await quote();
    assert.equal(Object.isFrozen(created), true);
    assert.throws(() => {
      (created as { status: QuoteStatus }).status = 'issued';
    }, TypeError);
  });
});

describe('status transitions', () => {
  it('permits the declared transitions only', () => {
    assert.equal(canTransition('draft', 'issued'), true);
    assert.equal(canTransition('needs_merchant_review', 'issued'), true);
    assert.equal(canTransition('issued', 'accepted'), true);
    assert.equal(canTransition('issued', 'rejected'), true);
    assert.equal(canTransition('accepted', 'issued'), false);
    assert.equal(canTransition('rejected', 'issued'), false);
    assert.equal(canTransition('accepted', 'rejected'), false);
  });

  it('throws on an invalid transition', async () => {
    const accepted = await quote({ status: 'accepted' });
    assert.throws(() => transitionQuote(accepted, 'issued'), (e: unknown) => {
      assert.ok(e instanceof QuoteMutationError);
      assert.equal(e.code, 'INVALID_STATUS_TRANSITION');
      return true;
    });
  });

  it('issues then accepts', async () => {
    const review = await quote();
    const issued = issueQuote(review);
    assert.equal(issued.status, 'issued');
    assert.equal(acceptQuote(issued).status, 'accepted');
  });

  it('rejects from review', async () => {
    const review = await quote();
    assert.equal(rejectQuote(review).status, 'rejected');
  });

  it('does not mutate the source quote', async () => {
    const review = await quote();
    issueQuote(review);
    assert.equal(review.status, 'needs_merchant_review');
  });
});

describe('derived expiry', () => {
  const EXPIRES = Date.UTC(2026, 2, 1, 0, 15, 0);

  it('is not expired before the deadline', async () => {
    const created = await quote();
    assert.equal(effectiveQuoteStatus(created, EXPIRES - 1), 'needs_merchant_review');
    assert.equal(isExpired(created, EXPIRES - 1), false);
  });

  it('is expired at and after the deadline', async () => {
    const created = await quote();
    assert.equal(effectiveQuoteStatus(created, EXPIRES), 'expired');
    assert.equal(effectiveQuoteStatus(created, EXPIRES + 60_000), 'expired');
  });

  for (const status of ['draft', 'needs_merchant_review', 'issued'] as QuoteStatus[]) {
    it(`derives expiry for ${status}`, async () => {
      const created = await quote({ status });
      assert.equal(effectiveQuoteStatus(created, EXPIRES + 1), 'expired');
    });
  }

  for (const status of ['accepted', 'rejected'] as QuoteStatus[]) {
    it(`never expires an ${status} quote`, async () => {
      const created = await quote({ status });
      assert.equal(effectiveQuoteStatus(created, EXPIRES + 10_000_000), status);
      assert.equal(isExpired(created, EXPIRES + 10_000_000), false);
    });
  }

  it('never persists an expired status', async () => {
    const created = await quote();
    assert.equal(effectiveQuoteStatus(created, EXPIRES), 'expired');
    // the stored value is untouched
    assert.equal(created.status, 'needs_merchant_review');
  });
});

describe('edits and diffs', () => {
  it('records a field-level diff, not a boolean flag', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    const { quote: edited, diff } = applyQuoteEdits(review, [
      { type: 'set_line_item_amount', line_id: lineId, amount_minor: 19_000, reason: 'loyalty discount' },
    ]);

    const amountChange = diff.find((d) => d.path === '/line_items/0/amount/amount_minor');
    assert.ok(amountChange);
    assert.equal(amountChange.before, 21_000);
    assert.equal(amountChange.after, 19_000);
    assert.equal(amountChange.reason, 'loyalty discount');
    assert.equal(edited.line_items[0]?.amount.amount_minor, 19_000);
  });

  it('recomputes the total from the final line items', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    const { quote: edited, diff } = applyQuoteEdits(review, [
      { type: 'set_line_item_amount', line_id: lineId, amount_minor: 19_000 },
    ]);
    assert.equal(edited.total.amount_minor, 19_000);
    const totalChange = diff.find((d) => d.path === '/total/amount_minor');
    assert.ok(totalChange);
    assert.equal(totalChange.before, 21_000);
    assert.equal(totalChange.after, 19_000);
  });

  it('keeps sum(line_items) === total after an edit', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    const { quote: edited } = applyQuoteEdits(review, [
      { type: 'set_line_item_amount', line_id: lineId, amount_minor: 12_345 },
    ]);
    const summed = sumMoney(edited.currency, edited.line_items.map((l) => l.amount));
    assert.equal(summed.amount_minor, edited.total.amount_minor);
  });

  it('offers no way to set the total directly', async () => {
    const review = await quote();
    // The edit union admits only line-item operations; the total is derived.
    const editTypes = ['set_line_item_amount', 'remove_line_item'];
    assert.equal(editTypes.includes('set_total'), false);
    assert.throws(() =>
      applyQuoteEdits(review, [{ type: 'set_total', amount_minor: 5 } as never]),
    );
  });

  it('rejects a fractional edited amount', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    assert.throws(() =>
      applyQuoteEdits(review, [{ type: 'set_line_item_amount', line_id: lineId, amount_minor: 100.5 }]),
    );
  });

  it('rejects an unknown line item', async () => {
    const review = await quote();
    assert.throws(
      () => applyQuoteEdits(review, [{ type: 'set_line_item_amount', line_id: 'ghost', amount_minor: 1 }]),
      (e: unknown) => {
        assert.ok(e instanceof QuoteMutationError);
        assert.equal(e.code, 'UNKNOWN_LINE_ITEM');
        return true;
      },
    );
  });

  it('refuses to empty a quote', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    assert.throws(
      () => applyQuoteEdits(review, [{ type: 'remove_line_item', line_id: lineId }]),
      (e: unknown) => {
        assert.ok(e instanceof QuoteMutationError);
        assert.equal(e.code, 'EMPTY_QUOTE');
        return true;
      },
    );
  });

  it('produces an empty diff when nothing actually changed', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    const { diff } = applyQuoteEdits(review, [
      { type: 'set_line_item_amount', line_id: lineId, amount_minor: 21_000 },
    ]);
    assert.deepEqual(diff, []);
  });

  it('does not mutate the source quote', async () => {
    const review = await quote();
    const lineId = review.line_items[0]!.line_id;
    applyQuoteEdits(review, [{ type: 'set_line_item_amount', line_id: lineId, amount_minor: 1_000 }]);
    assert.equal(review.total.amount_minor, 21_000);
  });
});
