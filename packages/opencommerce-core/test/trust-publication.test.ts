import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ContractValidationError } from '../src/errors.ts';
import {
  assertPublishable,
  canTransitionToPublished,
  evaluatePublication,
} from '../src/contract/publication.ts';
import {
  AUTHORIZING_STATES,
  BLOCKING_STATES,
  DEFAULT_REVIEW_STATE,
  commerciallyInfluentialPaths,
  isBlockingState,
  reviewStateAt,
} from '../src/contract/trust.ts';
import { validateContract } from '../src/contract/validate.ts';
import { withContractHash } from '../src/hash/contract-hash.ts';
import type { CommerceContractV0, ReviewState, TrustAnnotation } from '../src/contract/types.ts';
import { hashedLodgingContract } from './fixtures/synthetic.ts';

const RATE_PATH = '/offerings/items/1/values/base_rate';

async function withTrust(trust: TrustAnnotation[]): Promise<CommerceContractV0> {
  const base = await hashedLodgingContract();
  return { ...base, trust };
}

describe('review states', () => {
  it('blocks on extracted and rejected', () => {
    assert.deepEqual([...BLOCKING_STATES].sort(), ['extracted', 'rejected']);
    assert.equal(isBlockingState('extracted'), true);
    assert.equal(isBlockingState('rejected'), true);
  });

  it('authorizes on confirmed and edited', () => {
    assert.deepEqual([...AUTHORIZING_STATES].sort(), ['confirmed', 'edited']);
    assert.equal(isBlockingState('confirmed'), false);
    assert.equal(isBlockingState('edited'), false);
  });

  it('defaults un-annotated values to merchant-authored', () => {
    assert.equal(DEFAULT_REVIEW_STATE, 'confirmed');
  });
});

describe('commercially influential scope', () => {
  it('is derived from the hash preimage, not a field-name list', async () => {
    const contract = await hashedLodgingContract();
    const paths = commerciallyInfluentialPaths(contract);
    assert.ok(paths.includes('/offerings/items/1/values/base_rate/amount_minor'));
    assert.ok(paths.includes('/pricing/0/base_field'));
    assert.ok(paths.includes('/tax_treatment/rate_bps'));
    assert.ok(paths.includes('/quote_ttl/seconds'));
  });

  it('excludes metadata, trust and bookkeeping fields', async () => {
    const contract = await hashedLodgingContract();
    const paths = commerciallyInfluentialPaths(contract);
    for (const prefix of ['/metadata', '/trust', '/contract_id', '/status', '/created_at', '/version']) {
      assert.equal(paths.some((p) => p.startsWith(prefix)), false, prefix);
    }
  });
});

describe('publication gate', () => {
  it('publishes a fully merchant-authored contract', async () => {
    const contract = await hashedLodgingContract();
    const decision = evaluatePublication(contract);
    assert.equal(decision.publishable, true);
    assert.deepEqual(decision.blockers, []);
    assert.ok(decision.examined > 0);
  });

  it('blocks an extracted commercial value', async () => {
    const contract = await withTrust([{ path: RATE_PATH, state: 'extracted' }]);
    const decision = evaluatePublication(contract);
    assert.equal(decision.publishable, false);
    assert.ok(decision.blockers.length > 0);
    assert.ok(decision.blockers.every((b) => b.state === 'extracted'));
    assert.ok(decision.blockers.some((b) => b.path.startsWith(RATE_PATH)));
  });

  it('blocks a rejected commercial value', async () => {
    const contract = await withTrust([{ path: RATE_PATH, state: 'rejected' }]);
    assert.equal(evaluatePublication(contract).publishable, false);
  });

  it('allows a confirmed value', async () => {
    const contract = await withTrust([{ path: RATE_PATH, state: 'confirmed' }]);
    assert.equal(evaluatePublication(contract).publishable, true);
  });

  it('allows an edited value', async () => {
    const contract = await withTrust([{ path: RATE_PATH, state: 'edited' }]);
    assert.equal(evaluatePublication(contract).publishable, true);
  });

  it('reports the blocking path and the annotation responsible', async () => {
    const contract = await withTrust([{ path: RATE_PATH, state: 'extracted' }]);
    const blocker = evaluatePublication(contract).blockers[0];
    assert.ok(blocker);
    assert.equal(blocker.annotated_at, RATE_PATH);
    assert.ok(blocker.path.startsWith(RATE_PATH));
    assert.match(blocker.reason, /not been confirmed/i);
  });

  it('propagates an ancestor annotation to every nested leaf', async () => {
    const contract = await withTrust([{ path: '/offerings', state: 'extracted' }]);
    const decision = evaluatePublication(contract);
    assert.equal(decision.publishable, false);
    // every leaf under /offerings is blocked, not merely one
    assert.ok(decision.blockers.length > 5);
    assert.ok(decision.blockers.every((b) => b.path.startsWith('/offerings')));
  });

  it('prefers the most specific annotation', async () => {
    const contract = await withTrust([
      { path: '/offerings', state: 'confirmed' },
      { path: RATE_PATH, state: 'extracted' },
    ]);
    assert.equal(reviewStateAt(contract, `${RATE_PATH}/amount_minor`), 'extracted');
    assert.equal(reviewStateAt(contract, '/offerings/items/0/values/name'), 'confirmed');
    assert.equal(evaluatePublication(contract).publishable, false);
  });

  it('treats un-annotated leaves as merchant-authored', async () => {
    const contract = await hashedLodgingContract();
    assert.equal(reviewStateAt(contract, '/quote_ttl/seconds'), 'confirmed');
  });

  it('assertPublishable throws listing every blocking path', async () => {
    const contract = await withTrust([{ path: '/pricing', state: 'extracted' }]);
    assert.throws(
      () => assertPublishable(contract),
      (e: unknown) => {
        assert.ok(e instanceof ContractValidationError);
        assert.ok(e.issues.length > 0);
        assert.ok(e.issues.every((i) => i.code === 'PUBLICATION_BLOCKED'));
        return true;
      },
    );
  });

  it('assertPublishable is silent for an authorized contract', async () => {
    const contract = await hashedLodgingContract();
    assert.doesNotThrow(() => assertPublishable(contract));
  });
});

describe('status transitions', () => {
  it('permits draft -> published when authority is complete', async () => {
    const contract = await hashedLodgingContract();
    assert.equal(canTransitionToPublished(contract).publishable, true);
  });

  it('refuses to publish an archived contract', async () => {
    const base = await hashedLodgingContract();
    const archived: CommerceContractV0 = { ...base, status: 'archived' };
    const decision = canTransitionToPublished(archived);
    assert.equal(decision.publishable, false);
    assert.equal(decision.blockers[0]?.path, '/status');
  });
});

describe('gate and hash share one commercial definition', () => {
  it('an extracted value blocks publication yet does not alter the hash', async () => {
    const clean = await hashedLodgingContract();
    const annotated = await withTrust([{ path: RATE_PATH, state: 'extracted' }]);

    // Same commerce -> same identity...
    const rehashed = await withContractHash(annotated);
    assert.equal(rehashed.contract_hash, clean.contract_hash);

    // ...but authority differs, so publication is refused.
    assert.equal(evaluatePublication(clean).publishable, true);
    assert.equal(evaluatePublication(annotated).publishable, false);
  });

  it('every blocking annotation path is a real commercial path', async () => {
    const states: ReviewState[] = ['extracted', 'rejected'];
    for (const state of states) {
      const contract = await withTrust([{ path: RATE_PATH, state }]);
      // A dangling path would fail validation, so the gate can never govern
      // something outside commercial content.
      assert.equal(validateContract(contract).ok, true);
      assert.equal(evaluatePublication(contract).publishable, false);
    }
  });
});
