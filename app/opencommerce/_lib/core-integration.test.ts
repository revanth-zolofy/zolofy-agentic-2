import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  OpenCommerceService,
  evaluatePublication,
  validateContract,
  verifyContractHash,
} from '../../../packages/opencommerce-core/src/index';
import type { CommerceContract, FieldProvenance } from './types';
import {
  CoreAdapterError,
  exactRational,
  majorToMinor,
  toCommerceContractV0,
  type CoreAdapterReview,
} from './core-adapter';
import {
  CoreLocalContractRepository,
  CoreLocalEventRepository,
  CoreLocalQuoteRepository,
  CoreLocalSessionRepository,
  CoreLocalRepositoryError,
  coreStorageKeys,
  type StorageLike,
} from './core-local-repositories';

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class ThrowingStorage extends MemoryStorage {
  override setItem(_key: string, _value: string): void {
    throw new Error('quota exceeded');
  }
}

const extracted = (reviewStatus: FieldProvenance['reviewStatus']): FieldProvenance => ({
  sourceUrl: 'https://example.test/rates',
  sourceTitle: 'Rates',
  sourceExcerpt: 'Room from USD 145.25 per night',
  confidence: 'medium',
  reviewStatus,
  provider: 'firecrawl',
  extractedAt: '2026-08-04T09:00:00.000Z',
  contentHash: 'page_hash',
});

function legacyContract(reviewStatus: FieldProvenance['reviewStatus']): CommerceContract {
  return {
    merchantSlug: 'demo-hotel',
    channel: 'published',
    version: 7,
    updatedAt: '2026-08-04T10:00:00.000Z',
    publishedAt: '2026-08-04T10:00:00.000Z',
    merchant: {
      slug: 'demo-hotel',
      name: 'Demo Hotel',
      websiteUrl: 'https://example.test',
      location: 'Dubai',
      currency: 'USD',
      tagline: 'Synthetic fixture only',
      disclaimer: 'Synthetic fixture only',
      source: 'website_import',
      createdAt: '2026-08-04T08:00:00.000Z',
      namespaces: { sessions: 'ses_demo', traces: 'trc_demo' },
      offeringTypes: [
        {
          key: 'rooms',
          label: 'Rooms',
          labelSingular: 'Room',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true },
            { key: 'base_rate', label: 'Base rate', type: 'money', required: true },
          ],
          listColumns: ['name', 'base_rate'],
        },
      ],
      flows: [
        {
          key: 'stay',
          label: 'Book a stay',
          description: 'Resolve one room for an exact number of nights.',
          samplePrompts: ['Three nights'],
          variables: [
            {
              key: 'nights',
              label: 'Nights',
              type: 'number',
              required: true,
              min: 1,
              max: 30,
              question: 'How many nights?',
              parse: { patterns: ['(\\d+) nights?'] },
            },
          ],
          slots: [
            {
              key: 'room',
              label: 'Room',
              offeringType: 'rooms',
              required: true,
              prefer: [{ field: 'base_rate', direction: 'asc' }],
              price: { field: 'base_rate', multiplyBy: ['nights'], unitNote: '/ night' },
            },
          ],
          handoff: { label: 'Request booking', note: 'Synthetic only' },
        },
      ],
      provenance: { currency: extracted(reviewStatus) },
    },
    offerings: [
      {
        id: 'room_standard',
        type: 'rooms',
        status: 'active',
        values: { name: 'Standard room', base_rate: 145.25 },
        provenance: {
          name: extracted(reviewStatus),
          base_rate: extracted(reviewStatus),
        },
        needsConfirmation: reviewStatus === 'unreviewed' ? ['base_rate'] : undefined,
      },
    ],
  };
}

const reviewed: CoreAdapterReview = {
  currency: 'confirmed',
  generated_projection: 'confirmed',
  reviewed_at: '2026-08-04T10:05:00.000Z',
};

describe('PR4 legacy-to-Core vertical integration', () => {
  it('blocks extracted commerce, then publishes and creates an exact review Quote after confirmation', async () => {
    const unreviewed = await toCommerceContractV0(legacyContract('unreviewed'), {
      flowKey: 'stay',
      quoteTtlSeconds: 900,
    });

    assert.deepEqual(unreviewed.offerings.items[0]?.values.base_rate, {
      currency: 'USD',
      amount_minor: 14_525,
    });
    assert.equal(validateContract(unreviewed).ok, true);
    assert.equal((await verifyContractHash(unreviewed)).ok, true);
    assert.equal(evaluatePublication(unreviewed).publishable, false);
    assert.equal(
      unreviewed.trust.some((entry) =>
        entry.path === '/offerings/items/0/values/base_rate' && entry.state === 'extracted'),
      true,
    );
    assert.equal(
      unreviewed.trust.some((entry) => entry.path === '/pricing' && entry.state === 'extracted'),
      true,
    );

    const confirmed = await toCommerceContractV0(legacyContract('confirmed'), {
      flowKey: 'stay',
      quoteTtlSeconds: 900,
      review: reviewed,
    });
    assert.equal(evaluatePublication(confirmed).publishable, true);

    const storage = new MemoryStorage();
    const contracts = new CoreLocalContractRepository(storage);
    const quotes = new CoreLocalQuoteRepository(storage);
    const sessions = new CoreLocalSessionRepository(storage);
    const events = new CoreLocalEventRepository(storage);
    await contracts.putDraft(confirmed.merchant_id, confirmed);
    const published = await contracts.publish(confirmed.merchant_id, confirmed.contract_id);
    assert.equal(published.status, 'published');
    assert.equal((await verifyContractHash(published)).ok, true);
    assert.deepEqual(await contracts.getPublishedContract(confirmed.merchant_id), published);

    const service = new OpenCommerceService({
      contracts,
      quotes,
      sessions,
      events,
      eventId: (operationKey, ordinal, type) => `evt:${operationKey}:${ordinal}:${type}`,
    });
    const result = await service.createDraftQuote({
      merchantId: published.merchant_id,
      contractId: published.contract_id,
      inputs: { nights: 3 },
      quoteId: 'quote:test:1',
      operationKey: 'operation:test:1',
      now: 1_785_840_000_000,
    });

    assert.equal(result.status, 'created');
    if (result.status !== 'created') throw new Error('Expected a created Quote');
    assert.equal(result.quote.status, 'needs_merchant_review');
    assert.equal(result.quote.contract_hash, published.contract_hash);
    assert.deepEqual(result.quote.total, { currency: 'USD', amount_minor: 43_575 });
    assert.deepEqual(result.events.map((event) => event.type), [
      'resolution_started',
      'quote_created',
      'merchant_review_requested',
    ]);
    assert.notEqual(result.quote.status, 'issued');
    for (let index = 0; index < storage.length; index += 1) {
      assert.equal(storage.key(index)?.includes('esku'), false);
    }
  });

  it('rejects ambiguous money, unsupported semantics, and implicit flow selection', async () => {
    assert.equal(majorToMinor('145.25', 'USD'), 14_525);
    assert.deepEqual(exactRational(1.25), { n: 5, d: 4 });
    assert.throws(() => majorToMinor('1.999', 'USD'), CoreAdapterError);
    assert.throws(() => majorToMinor('1e2', 'USD'), CoreAdapterError);
    assert.throws(() => majorToMinor(Number.POSITIVE_INFINITY, 'USD'), CoreAdapterError);

    await assert.rejects(
      toCommerceContractV0(legacyContract('confirmed'), {
        flowKey: '',
        quoteTtlSeconds: 900,
        review: reviewed,
      }),
      (error: unknown) => error instanceof CoreAdapterError && error.code === 'AMBIGUOUS_FLOW',
    );

    const unsupported = legacyContract('confirmed');
    unsupported.merchant.flows![0]!.slots[0]!.keywordBoost = true;
    await assert.rejects(
      toCommerceContractV0(unsupported, {
        flowKey: 'stay',
        quoteTtlSeconds: 900,
        review: reviewed,
      }),
      (error: unknown) =>
        error instanceof CoreAdapterError && error.code === 'UNSUPPORTED_SELECTION',
    );
  });

  it('does not treat curated pre-confirmation as merchant authority', async () => {
    const curated = legacyContract('confirmed');
    curated.merchant.source = 'curated_import';
    curated.merchant.provenance!.currency!.provider = 'curated';
    for (const field of Object.values(curated.offerings[0]!.provenance!)) {
      field.provider = 'curated';
    }
    const adapted = await toCommerceContractV0(curated, {
      flowKey: 'stay',
      quoteTtlSeconds: 900,
      review: reviewed,
    });
    assert.equal(
      adapted.trust.find((entry) => entry.path === '/offerings/items/0/values/name')?.state,
      'extracted',
    );
    assert.equal(evaluatePublication(adapted).publishable, false);
  });

  it('fails closed on storage errors and rejects tampered Core contracts on read', async () => {
    const confirmed = await toCommerceContractV0(legacyContract('confirmed'), {
      flowKey: 'stay',
      quoteTtlSeconds: 900,
      review: reviewed,
    });
    await assert.rejects(
      new CoreLocalContractRepository(new ThrowingStorage()).putDraft(
        confirmed.merchant_id,
        confirmed,
      ),
      (error: unknown) =>
        error instanceof CoreLocalRepositoryError && error.code === 'STORAGE_WRITE_FAILED',
    );

    const storage = new MemoryStorage();
    const contracts = new CoreLocalContractRepository(storage);
    await contracts.putDraft(confirmed.merchant_id, confirmed);
    const key = coreStorageKeys.contracts(confirmed.merchant_id);
    const state = JSON.parse(storage.getItem(key)!) as {
      contracts: Record<string, { offerings: { items: Array<{ values: Record<string, unknown> }> } }>;
    };
    state.contracts[confirmed.contract_id]!.offerings.items[0]!.values.base_rate = {
      currency: 'USD',
      amount_minor: 1,
    };
    storage.setItem(key, JSON.stringify(state));
    await assert.rejects(
      contracts.getContract(confirmed.merchant_id, confirmed.contract_id),
      (error: unknown) =>
        error instanceof CoreLocalRepositoryError && error.code === 'CONTRACT_INVALID',
    );
  });
});
