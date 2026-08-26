import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import {
  CoreApiError,
  createCoreQuote,
  publishCoreContract,
} from './core-api-client';

const root = new URL('../../../', import.meta.url);

async function source(relative: string): Promise<string> {
  return readFile(new URL(relative, root), 'utf8');
}

describe('PR5 browser/server authority boundary', () => {
  it('never falls back to localStorage when server Quote creation fails', async () => {
    let requests = 0;
    const failingFetch: typeof fetch = async () => {
      requests += 1;
      return new Response(JSON.stringify({ error: { code: 'DATABASE_UNAVAILABLE', message: 'down' } }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    };
    await assert.rejects(
      createCoreQuote('merchant-a', { nights: 2 }, { fetch: failingFetch, idempotencyKey: 'create:test' }),
      (error: unknown) => error instanceof CoreApiError && error.code === 'DATABASE_UNAVAILABLE',
    );
    assert.equal(requests, 1);
  });

  it('sends publication authority evidence and admin authorization to the server', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const response = { contract: { status: 'published' } };
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const result = await publishCoreContract(
      'merchant-a',
      { merchantSlug: 'merchant-a' } as never,
      'flow-a',
      {
        merchant_id: 'merchant-a',
        legacy_version: 1,
        flow_key: 'flow-a',
        currency: 'confirmed',
        generated_projection: 'confirmed',
        reviewed_at: '2026-08-04T10:30:00.000Z',
      },
      'preview-password',
      { fetch: fakeFetch, idempotencyKey: 'publish:test' },
    );
    assert.deepEqual(result, response);
    assert.equal(calls.length, 1);
    const headers = new Headers(calls[0]?.init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer preview-password');
    assert.equal(headers.get('idempotency-key'), 'publish:test');
  });

  it('keeps production components off browser Core repositories', async () => {
    const workspace = await source('app/opencommerce/_components/workspace.tsx');
    const editor = await source('app/opencommerce/_components/merchant-lab-editor.tsx');
    const pilot = await source('app/opencommerce/_components/pilot-runtime.tsx');
    assert.doesNotMatch(workspace, /core-local-repositories/);
    assert.doesNotMatch(editor, /core-local-repositories/);
    assert.doesNotMatch(pilot, /core-local-repositories/);
    // Publication moved out of the workspace shell and into the persisted
    // Merchant Lab editor, but it still has to travel over the HTTP client.
    assert.match(editor, /publishMerchantLabDraft\(/);
    assert.match(pilot, /createCoreQuote\(/);
    assert.match(pilot, /channel === 'draft'/);
  });

  it('never lets a browser-local draft decide which workspace renders', async () => {
    const workspace = await source('app/opencommerce/_components/workspace.tsx');
    // The canonical workspace may DETECT a legacy local draft (to offer an
    // explicit import/discard), but it must never branch its rendered
    // implementation on one — that was the split-brain this replaced.
    assert.match(workspace, /MerchantLabEditor/);
    assert.doesNotMatch(workspace, /if \(!?contract\)/);
    assert.doesNotMatch(workspace, /No workspace for/);
  });
});
