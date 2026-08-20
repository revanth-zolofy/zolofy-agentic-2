/**
 * Resolution Fidelity Benchmark — reusable harness.
 *
 * Measures whether Core's existing Contract vocabulary + resolve() can
 * reproduce REAL merchants' REAL published quoted prices exactly, before any
 * new pricing primitive is proposed or built. See
 * `.hermes/plans/*-resolution-fidelity-benchmark-v0.md` for the sprint this
 * supports.
 *
 * Two kinds of case:
 *  - `representable: true`  — a hand-authored Contract exists; the harness
 *    calls the real `resolve()` and compares the total to the minor unit.
 *    "Pass" here is not assumed by construction — a case can still come back
 *    `mismatch` if the fixture or Core itself is wrong.
 *  - `representable: false` — no Contract can express the real commercial
 *    rule at all (a structural vocabulary gap). No resolve() call is made;
 *    fabricating an approximate Contract just to produce a number would be
 *    a post-hoc price correction, which this benchmark exists to refuse.
 *
 * This file is pure and has no I/O — it only evaluates in-memory cases
 * against the real Core resolver.
 */

import { resolve } from '../../src/resolver/resolve.ts';
import { withContractHash } from '../../src/hash/contract-hash.ts';
import { validateContract } from '../../src/contract/validate.ts';
import type { CommerceContractV0, UnhashedContract } from '../../src/contract/types.ts';
import type { RawInputs } from '../../src/resolver/types.ts';
import type { CurrencyCode } from '../../src/money/index.ts';

export type SourceRef = {
  /** Real, currently operating business. No customer/transaction data. */
  readonly merchant: string;
  /** Public URL the numbers were read from. */
  readonly url: string;
  /** ISO date the page was captured — published rates change over time. */
  readonly capturedAt: string;
  readonly note?: string;
};

type CaseCommon = {
  readonly id: string;
  readonly sourceRef: SourceRef;
  /** What a real buyer asked for. */
  readonly scenario: string;
  /** The specific real commercial rule(s) this case exercises, in prose. */
  readonly commercialRules: string;
  /** The merchant's real quoted total for this scenario, in minor units. */
  readonly expectedTotalMinor: number;
  readonly expectedCurrency: CurrencyCode;
};

export type RepresentableCase = CaseCommon & {
  readonly representable: true;
  readonly contract: UnhashedContract;
  readonly inputs: RawInputs;
};

export type GapCase = CaseCommon & {
  readonly representable: false;
  readonly gap: {
    /** Short, stable slug for taxonomy grouping, e.g. "date_range_pricing". */
    readonly missingPrimitive: string;
    /** Precise prose: which specific rule can't be expressed, and why. */
    readonly detail: string;
  };
};

export type BenchmarkCase = RepresentableCase | GapCase;

export type CaseOutcome =
  | {
      readonly id: string;
      readonly merchant: string;
      readonly verdict: 'pass';
      readonly actualTotalMinor: number;
    }
  | {
      readonly id: string;
      readonly merchant: string;
      readonly verdict: 'mismatch';
      readonly expectedTotalMinor: number;
      readonly actualTotalMinor: number | null;
      readonly detail: string;
    }
  | {
      readonly id: string;
      readonly merchant: string;
      readonly verdict: 'gap';
      readonly missingPrimitive: string;
      readonly detail: string;
    };

export type BenchmarkReport = {
  readonly total: number;
  readonly passed: number;
  readonly outcomes: readonly CaseOutcome[];
  /** missingPrimitive slug -> case ids, ranked by how many cases it blocks. */
  readonly taxonomy: readonly { readonly missingPrimitive: string; readonly caseIds: readonly string[] }[];
};

/** Hash and validate a hand-authored draft the same way any Core caller must. */
export async function buildFixtureContract(unhashed: UnhashedContract): Promise<CommerceContractV0> {
  const hashed = await withContractHash(unhashed);
  const validated = validateContract(hashed);
  if (!validated.ok) {
    throw new Error(
      `Fidelity fixture failed Core contract validation: ${validated.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')}`,
    );
  }
  return validated.value;
}

export async function evaluateCase(testCase: BenchmarkCase): Promise<CaseOutcome> {
  if (!testCase.representable) {
    return {
      id: testCase.id,
      merchant: testCase.sourceRef.merchant,
      verdict: 'gap',
      missingPrimitive: testCase.gap.missingPrimitive,
      detail: testCase.gap.detail,
    };
  }

  const contract = await buildFixtureContract(testCase.contract);
  const result = resolve(contract, testCase.inputs);

  if (result.status !== 'resolved') {
    const detail = result.status === 'missing_inputs'
      ? `resolve() reported missing inputs: ${result.missing.map((input) => input.key).join(', ')}`
      : `resolve() reported unresolvable: ${result.reasons.map((reason) => reason.detail).join('; ')}`;
    return {
      id: testCase.id,
      merchant: testCase.sourceRef.merchant,
      verdict: 'mismatch',
      expectedTotalMinor: testCase.expectedTotalMinor,
      actualTotalMinor: null,
      detail,
    };
  }

  const { total } = result.result;
  if (total.amount_minor !== testCase.expectedTotalMinor || total.currency !== testCase.expectedCurrency) {
    return {
      id: testCase.id,
      merchant: testCase.sourceRef.merchant,
      verdict: 'mismatch',
      expectedTotalMinor: testCase.expectedTotalMinor,
      actualTotalMinor: total.amount_minor,
      detail: `Core resolved ${total.currency} ${total.amount_minor} (minor units); expected ${testCase.expectedCurrency} ${testCase.expectedTotalMinor}`,
    };
  }

  return { id: testCase.id, merchant: testCase.sourceRef.merchant, verdict: 'pass', actualTotalMinor: total.amount_minor };
}

export async function runBenchmark(cases: readonly BenchmarkCase[]): Promise<BenchmarkReport> {
  const outcomes = await Promise.all(cases.map(evaluateCase));
  const passed = outcomes.filter((outcome) => outcome.verdict === 'pass').length;

  const byPrimitive = new Map<string, string[]>();
  for (const outcome of outcomes) {
    if (outcome.verdict !== 'gap') continue;
    const bucket = byPrimitive.get(outcome.missingPrimitive) ?? [];
    bucket.push(outcome.id);
    byPrimitive.set(outcome.missingPrimitive, bucket);
  }
  const taxonomy = [...byPrimitive.entries()]
    .map(([missingPrimitive, caseIds]) => ({ missingPrimitive, caseIds: caseIds as readonly string[] }))
    .sort((a, b) => b.caseIds.length - a.caseIds.length);

  return { total: cases.length, passed, outcomes, taxonomy };
}

/** Human-readable scorecard, for local runs and CI logs. */
export function formatReport(report: BenchmarkReport): string {
  const lines: string[] = [];
  lines.push(`Resolution Fidelity Benchmark: ${report.passed}/${report.total} exact`);
  lines.push('');
  for (const outcome of report.outcomes) {
    const marker = outcome.verdict === 'pass' ? 'PASS' : outcome.verdict === 'gap' ? 'GAP ' : 'FAIL';
    const detail = outcome.verdict === 'pass'
      ? `${outcome.actualTotalMinor}`
      : outcome.verdict === 'gap'
        ? outcome.missingPrimitive
        : outcome.detail;
    lines.push(`  [${marker}] ${outcome.merchant} :: ${outcome.id} — ${detail}`);
  }
  if (report.taxonomy.length > 0) {
    lines.push('');
    lines.push('Failure taxonomy (ranked by cases blocked):');
    for (const entry of report.taxonomy) {
      lines.push(`  ${entry.caseIds.length}x ${entry.missingPrimitive} — ${entry.caseIds.join(', ')}`);
    }
  }
  return lines.join('\n');
}
