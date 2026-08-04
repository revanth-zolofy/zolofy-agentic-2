import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BASIS_POINT_SCALE,
  MAX_AMOUNT_MINOR,
  addMoney,
  basisPoints,
  computeLineItemAmount,
  divRoundHalfUpAwayFromZero,
  exponentOf,
  fromBigInt,
  isMoney,
  isSupportedCurrency,
  isValidMinorAmount,
  markupFromBasisPoints,
  money,
  rational,
  sumMoney,
} from '../src/money/index.ts';
import { MoneyError } from '../src/errors.ts';

describe('currency allowlist', () => {
  it('accepts exactly the four supported currencies', () => {
    for (const code of ['INR', 'USD', 'EUR', 'AED']) {
      assert.equal(isSupportedCurrency(code), true, code);
      assert.equal(exponentOf(code as 'USD'), 2);
    }
  });

  it('rejects currencies that were not explicitly added', () => {
    for (const code of ['GBP', 'JPY', 'AUD', 'BTC', '', 'usd', null, 42]) {
      assert.equal(isSupportedCurrency(code), false, String(code));
    }
  });

  it('refuses to construct money in an unsupported currency', () => {
    assert.throws(() => money('GBP' as 'USD', 100), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'UNSUPPORTED_CURRENCY');
      return true;
    });
  });
});

describe('minor units', () => {
  it('accepts integers within the ceiling', () => {
    assert.equal(isValidMinorAmount(0), true);
    assert.equal(isValidMinorAmount(-1), true);
    assert.equal(isValidMinorAmount(MAX_AMOUNT_MINOR), true);
    assert.equal(isValidMinorAmount(-MAX_AMOUNT_MINOR), true);
  });

  it('rejects non-integers, overflow and negative zero', () => {
    assert.equal(isValidMinorAmount(10.5), false);
    assert.equal(isValidMinorAmount(0.1), false);
    assert.equal(isValidMinorAmount(NaN), false);
    assert.equal(isValidMinorAmount(Infinity), false);
    assert.equal(isValidMinorAmount(MAX_AMOUNT_MINOR + 1), false);
    assert.equal(isValidMinorAmount(-0), false);
    assert.equal(isValidMinorAmount('100'), false);
  });

  it('rejects a fractional amount at construction', () => {
    assert.throws(() => money('USD', 10.5), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'NON_INTEGER_NUMBER');
      return true;
    });
  });

  it('validates the Money shape', () => {
    assert.equal(isMoney({ currency: 'USD', amount_minor: 100 }), true);
    assert.equal(isMoney({ currency: 'USD', amount_minor: 1.5 }), false);
    assert.equal(isMoney({ currency: 'GBP', amount_minor: 100 }), false);
    assert.equal(isMoney(null), false);
  });
});

describe('BigInt arithmetic near the ceiling', () => {
  it('chains additions right up to MAX_AMOUNT_MINOR', () => {
    const half = money('USD', MAX_AMOUNT_MINOR / 2);
    const total = addMoney(half, half);
    assert.equal(total.amount_minor, MAX_AMOUNT_MINOR);
  });

  it('rejects a sum that exceeds the ceiling', () => {
    const near = money('USD', MAX_AMOUNT_MINOR);
    assert.throws(() => addMoney(near, money('USD', 1)), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'AMOUNT_OVERFLOW');
      return true;
    });
  });

  it('rejects a BigInt result outside the persisted range', () => {
    assert.throws(() => fromBigInt('USD', BigInt(MAX_AMOUNT_MINOR) + 1n), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'AMOUNT_OVERFLOW');
      return true;
    });
  });

  it('refuses to mix currencies', () => {
    assert.throws(() => addMoney(money('USD', 1), money('EUR', 1)), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'CURRENCY_MISMATCH');
      return true;
    });
    assert.throws(() => sumMoney('USD', [money('USD', 1), money('INR', 1)]));
  });

  it('sums a list exactly', () => {
    const total = sumMoney('INR', [money('INR', 199), money('INR', 1), money('INR', -100)]);
    assert.equal(total.amount_minor, 100);
  });
});

describe('HALF_UP_AWAY_FROM_ZERO rounding', () => {
  it('rounds exact halves away from zero on both signs', () => {
    assert.equal(divRoundHalfUpAwayFromZero(5n, 2n), 3n); //  2.5 ->  3
    assert.equal(divRoundHalfUpAwayFromZero(-5n, 2n), -3n); // -2.5 -> -3
    assert.equal(divRoundHalfUpAwayFromZero(3n, 2n), 2n); //  1.5 ->  2
    assert.equal(divRoundHalfUpAwayFromZero(-3n, 2n), -2n); // -1.5 -> -2
  });

  it('rounds below the half toward zero', () => {
    assert.equal(divRoundHalfUpAwayFromZero(4n, 3n), 1n); //  1.33 ->  1
    assert.equal(divRoundHalfUpAwayFromZero(-4n, 3n), -1n); // -1.33 -> -1
  });

  it('rounds above the half away from zero', () => {
    assert.equal(divRoundHalfUpAwayFromZero(5n, 3n), 2n); //  1.67 ->  2
    assert.equal(divRoundHalfUpAwayFromZero(-5n, 3n), -2n); // -1.67 -> -2
  });

  it('is exact when there is no remainder', () => {
    assert.equal(divRoundHalfUpAwayFromZero(10n, 5n), 2n);
    assert.equal(divRoundHalfUpAwayFromZero(-10n, 5n), -2n);
    assert.equal(divRoundHalfUpAwayFromZero(0n, 7n), 0n);
  });

  it('refuses a non-positive denominator', () => {
    assert.throws(() => divRoundHalfUpAwayFromZero(1n, 0n));
    assert.throws(() => divRoundHalfUpAwayFromZero(1n, -2n));
  });
});

describe('rationals and basis points', () => {
  it('accepts integer numerator and positive integer denominator', () => {
    const r = rational(3, 4);
    assert.deepEqual({ n: r.n, d: r.d }, { n: 3, d: 4 });
  });

  it('rejects floating-point commercial factors', () => {
    assert.throws(() => rational(1.5, 2), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'FLOAT_FACTOR_REJECTED');
      return true;
    });
    assert.throws(() => rational(1, 2.5), (e: unknown) => {
      assert.ok(e instanceof MoneyError);
      assert.equal(e.code, 'FLOAT_FACTOR_REJECTED');
      return true;
    });
  });

  it('rejects a zero or negative denominator', () => {
    assert.throws(() => rational(1, 0));
    assert.throws(() => rational(1, -3));
  });

  it('represents percentages as integer basis points', () => {
    const quarter = basisPoints(2_500);
    assert.deepEqual({ n: quarter.n, d: quarter.d }, { n: 2_500, d: BASIS_POINT_SCALE });
    const markup = markupFromBasisPoints(250);
    assert.deepEqual({ n: markup.n, d: markup.d }, { n: 10_250, d: BASIS_POINT_SCALE });
  });

  it('rejects fractional basis points', () => {
    assert.throws(() => basisPoints(12.5));
  });
});

describe('line items: multiply first, divide last, round once', () => {
  it('applies integer quantities exactly', () => {
    const amount = computeLineItemAmount({
      base: money('USD', 7_000),
      quantities: [3, 2],
    });
    assert.equal(amount.amount_minor, 42_000);
  });

  it('rounds only after every factor is applied', () => {
    // 100 * 1/3 * 3 === 100 exactly; rounding per-step would yield 99.
    const amount = computeLineItemAmount({
      base: money('USD', 100),
      factors: [rational(1, 3), rational(3, 1)],
    });
    assert.equal(amount.amount_minor, 100);
  });

  it('rounds the final result half-up away from zero', () => {
    // 101 * 1/2 = 50.5 -> 51
    assert.equal(
      computeLineItemAmount({ base: money('USD', 101), factors: [rational(1, 2)] }).amount_minor,
      51,
    );
    // -101 * 1/2 = -50.5 -> -51
    assert.equal(
      computeLineItemAmount({ base: money('USD', -101), factors: [rational(1, 2)] }).amount_minor,
      -51,
    );
  });

  it('applies a basis-point markup exactly', () => {
    // 4500 * 10250/10000 = 4612.5 -> 4613
    const amount = computeLineItemAmount({
      base: money('EUR', 4_500),
      factors: [markupFromBasisPoints(250)],
    });
    assert.equal(amount.amount_minor, 4_613);
  });

  it('rejects float quantities', () => {
    assert.throws(
      () => computeLineItemAmount({ base: money('USD', 100), quantities: [1.5] }),
      (e: unknown) => {
        assert.ok(e instanceof MoneyError);
        assert.equal(e.code, 'FLOAT_FACTOR_REJECTED');
        return true;
      },
    );
  });

  it('rejects negative quantities', () => {
    assert.throws(() => computeLineItemAmount({ base: money('USD', 100), quantities: [-1] }));
  });

  it('rejects a result beyond MAX_AMOUNT_MINOR', () => {
    assert.throws(
      () =>
        computeLineItemAmount({
          base: money('USD', MAX_AMOUNT_MINOR),
          quantities: [2],
        }),
      (e: unknown) => {
        assert.ok(e instanceof MoneyError);
        assert.equal(e.code, 'AMOUNT_OVERFLOW');
        return true;
      },
    );
  });

  it('rejects an intermediate that would explode BigInt work', () => {
    assert.throws(() =>
      computeLineItemAmount({
        base: money('USD', MAX_AMOUNT_MINOR),
        quantities: [1_000_000_000, 1_000_000_000],
      }),
    );
  });

  it('rejects a non-rational factor', () => {
    assert.throws(() =>
      computeLineItemAmount({
        base: money('USD', 100),
        factors: [{ n: 1.5, d: 2 } as never],
      }),
    );
  });
});
