import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CoreHttpError, readJsonBody } from './request-boundary';

const LIMIT = 256 * 1024;

function streamedRequest(chunks: readonly Uint8Array[], contentLength?: number): Request {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index++];
      if (chunk === undefined) controller.close();
      else controller.enqueue(chunk);
    },
  });
  return new Request('http://test/quotes', {
    method: 'POST',
    headers: contentLength === undefined ? {} : { 'content-length': String(contentLength) },
    body,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
}

async function rejectsWith(request: Request, status: number, code: string) {
  await assert.rejects(
    readJsonBody(request),
    (error: unknown) => error instanceof CoreHttpError && error.status === status && error.code === code,
  );
}

describe('bounded JSON request bodies', () => {
  it('accepts valid JSON below the byte limit', async () => {
    const body = new TextEncoder().encode(JSON.stringify({ inputs: { nights: 2 } }));
    assert.deepEqual(await readJsonBody(streamedRequest([body])), { inputs: { nights: 2 } });
  });

  it('rejects a declared Content-Length above the limit before reading', async () => {
    let pulled = false;
    const body = new ReadableStream<Uint8Array>({ pull() { pulled = true; } });
    const request = new Request('http://test', {
      method: 'POST', headers: { 'content-length': String(LIMIT + 1) }, body, duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    await rejectsWith(request, 413, 'REQUEST_TOO_LARGE');
    assert.equal(pulled, false);
  });

  it('stops a chunked body when actual bytes cross the limit', async () => {
    const chunk = new Uint8Array(128 * 1024);
    await rejectsWith(streamedRequest([chunk, chunk, new Uint8Array(1)]), 413, 'REQUEST_TOO_LARGE');
  });

  it('counts multibyte UTF-8 bytes rather than JavaScript characters', async () => {
    const encoded = new TextEncoder().encode(JSON.stringify({ value: '€'.repeat(90_000) }));
    assert.ok(encoded.byteLength > LIMIT);
    await rejectsWith(streamedRequest([encoded]), 413, 'REQUEST_TOO_LARGE');
  });

  it('rejects malformed bounded JSON', async () => {
    await rejectsWith(streamedRequest([new TextEncoder().encode('{"broken":')]), 400, 'INVALID_JSON');
  });

  it('cancels the remaining stream after crossing the limit', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(LIMIT + 1));
      },
      cancel() { cancelled = true; },
    });
    const request = new Request('http://test', {
      method: 'POST', body, duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    await rejectsWith(request, 413, 'REQUEST_TOO_LARGE');
    assert.equal(cancelled, true);
  });
});
