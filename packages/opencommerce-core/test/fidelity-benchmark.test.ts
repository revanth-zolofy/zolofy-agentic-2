/**
 * Resolution Fidelity Benchmark v0 — permanent regression suite.
 *
 * Measures whether Core's existing Contract vocabulary + resolve() can
 * reproduce 3 real merchants' real published quoted prices exactly (~5
 * cases each), before any new pricing primitive is proposed. See
 * `.hermes/plans/*-resolution-fidelity-benchmark-v0.md`.
 *
 * This suite must stay green: every `representable: true` case is asserted
 * to `pass` (a mismatch here is a real fixture or Core bug to fix), and
 * every `representable: false` case is asserted to classify as `gap` under
 * its documented missing primitive (a change here means the vocabulary
 * gap was closed or the fixture's classification drifted — both are
 * reasons to deliberately update this file, not reasons it should fail
 * silently).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatReport, runBenchmark, type BenchmarkCase } from './fidelity/harness.ts';
import { publicStorageCases } from './fidelity/fixtures/public-storage.ts';
import { charlieOsPhotographyCases } from './fidelity/fixtures/charlie-os-photography.ts';
import { heritageInnCases } from './fidelity/fixtures/heritage-inn.ts';

const ALL_CASES: readonly BenchmarkCase[] = [
  ...publicStorageCases,
  ...charlieOsPhotographyCases,
  ...heritageInnCases,
];

describe('Resolution Fidelity Benchmark v0', () => {
  it('covers exactly 3 merchants and 15 cases', () => {
    assert.equal(ALL_CASES.length, 15);
    const merchants = new Set(ALL_CASES.map((testCase) => testCase.sourceRef.merchant));
    assert.equal(merchants.size, 3);
  });

  it('every case cites a real, dated public source', () => {
    for (const testCase of ALL_CASES) {
      assert.ok(testCase.sourceRef.url.startsWith('https://'), testCase.id);
      assert.match(testCase.sourceRef.capturedAt, /^\d{4}-\d{2}-\d{2}$/, testCase.id);
    }
  });

  it('reproduces every representable case exactly, to the minor currency unit', async () => {
    const report = await runBenchmark(ALL_CASES);
    const representableIds = new Set(ALL_CASES.filter((c) => c.representable).map((c) => c.id));
    for (const outcome of report.outcomes) {
      if (!representableIds.has(outcome.id)) continue;
      assert.equal(outcome.verdict, 'pass', `${outcome.id}: ${outcome.verdict === 'mismatch' ? outcome.detail : ''}`);
    }
  });

  it('classifies every non-representable case under its documented vocabulary gap', async () => {
    const report = await runBenchmark(ALL_CASES);
    const gapIds = new Map(ALL_CASES.filter((c) => !c.representable).map((c) => [c.id, c.gap.missingPrimitive]));
    for (const outcome of report.outcomes) {
      const expectedPrimitive = gapIds.get(outcome.id);
      if (expectedPrimitive === undefined) continue;
      assert.equal(outcome.verdict, 'gap', outcome.id);
      if (outcome.verdict === 'gap') assert.equal(outcome.missingPrimitive, expectedPrimitive, outcome.id);
    }
  });

  it('scores 10/15 exact today: 5/5 storage, 4/5 photography, 1/5 hotel', async () => {
    const report = await runBenchmark(ALL_CASES);
    // Pinned so this test breaks LOUDLY (not silently) the moment the score
    // changes in either direction — a regression, or real vocabulary
    // progress that deserves an updated benchmark, not a quiet drift.
    assert.equal(report.total, 15);
    assert.equal(report.passed, 10);
    assert.deepEqual(
      report.taxonomy.map((entry) => ({ primitive: entry.missingPrimitive, count: entry.caseIds.length })),
      [
        { primitive: 'date_range_pricing', count: 4 },
        { primitive: 'tiered_bulk_unit_pricing', count: 1 },
      ],
    );
  });

  it('prints the scorecard', async () => {
    const report = await runBenchmark(ALL_CASES);
    console.log(`\n${formatReport(report)}\n`);
  });
});
