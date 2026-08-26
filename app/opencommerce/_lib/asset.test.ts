/**
 * What may be stored as a merchant asset, and how it is identified.
 *
 * The property being defended: this origin serves an admin-gated surface,
 * so anything it will later hand back with an image content-type has to be
 * proven to be an image by its own bytes -- never by a `Content-Type`
 * header or a file extension, both of which are claims made by whoever is
 * uploading.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ACCEPTED_ASSET_MIME,
  MAX_ASSET_BYTES,
  assetUrl,
  detectAssetMime,
  inspectAssetBytes,
  isAssetId,
} from './asset';
import { normalizeMediaUrl } from './merchant-profile';

const bytesOf = (...values: number[]) => new Uint8Array(values);
const padded = (head: number[], length = 64) => {
  const out = new Uint8Array(length);
  out.set(head, 0);
  return out;
};

const PNG = padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = padded([0xff, 0xd8, 0xff, 0xe0]);
const GIF = padded([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP = (() => {
  const out = padded([0x52, 0x49, 0x46, 0x46]);
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  return out;
})();
const AVIF = (() => {
  const out = new Uint8Array(64);
  out.set([0x66, 0x74, 0x79, 0x70], 4);
  out.set([0x61, 0x76, 0x69, 0x66], 8);
  return out;
})();

describe('An image is identified by its own bytes', () => {
  it('recognises every format the allow-list names', () => {
    assert.equal(detectAssetMime(PNG), 'image/png');
    assert.equal(detectAssetMime(JPEG), 'image/jpeg');
    assert.equal(detectAssetMime(GIF), 'image/gif');
    assert.equal(detectAssetMime(WEBP), 'image/webp');
    assert.equal(detectAssetMime(AVIF), 'image/avif');
  });

  it('every recognised type is one the allow-list permits', () => {
    for (const sample of [PNG, JPEG, GIF, WEBP, AVIF]) {
      const mime = detectAssetMime(sample);
      assert.equal((ACCEPTED_ASSET_MIME as readonly string[]).includes(mime!), true);
    }
  });

  it('refuses HTML, however it is labelled', () => {
    /* The exact upload a stored-XSS attempt makes: a document with an
     * image extension and an image Content-Type. Neither is consulted. */
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    assert.equal(detectAssetMime(html), undefined);
    const inspected = inspectAssetBytes(html);
    assert.equal(inspected.ok, false);
    assert.equal((inspected as { rejection: { code: string } }).rejection.code, 'UNSUPPORTED_TYPE');
  });

  it('refuses SVG, which is a document that can carry script', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    assert.equal(detectAssetMime(svg), undefined);
  });

  it('refuses a truncated header rather than guessing', () => {
    assert.equal(detectAssetMime(bytesOf(0x89, 0x50)), undefined);
    assert.equal(detectAssetMime(new Uint8Array(0)), undefined);
  });

  it('refuses a RIFF container that is not WebP', () => {
    /* A .wav is RIFF too; only the WEBP fourcc at offset 8 makes it one. */
    const wav = padded([0x52, 0x49, 0x46, 0x46]);
    wav.set([0x57, 0x41, 0x56, 0x45], 8);
    assert.equal(detectAssetMime(wav), undefined);
  });
});

describe('Size and emptiness are decided before type', () => {
  it('rejects an empty file with a merchant-readable reason', () => {
    const inspected = inspectAssetBytes(new Uint8Array(0));
    assert.equal(inspected.ok, false);
    assert.equal((inspected as { rejection: { code: string } }).rejection.code, 'EMPTY');
  });

  it('rejects anything past the ceiling, and says how big it was', () => {
    const oversized = new Uint8Array(MAX_ASSET_BYTES + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const inspected = inspectAssetBytes(oversized);
    assert.equal(inspected.ok, false);
    const rejection = (inspected as { rejection: { code: string; message: string } }).rejection;
    assert.equal(rejection.code, 'TOO_LARGE');
    assert.match(rejection.message, /4\.0 MB/);
  });

  it('accepts a well-formed image at the ceiling', () => {
    const atLimit = new Uint8Array(MAX_ASSET_BYTES);
    atLimit.set([0xff, 0xd8, 0xff, 0xe0], 0);
    const inspected = inspectAssetBytes(atLimit);
    assert.equal(inspected.ok, true);
    assert.equal((inspected as { mime: string }).mime, 'image/jpeg');
  });
});

describe('Asset addressing', () => {
  it('accepts only a full sha256 identity', () => {
    assert.equal(isAssetId(`sha256:${'a'.repeat(64)}`), true);
    assert.equal(isAssetId(`sha256:${'A'.repeat(64)}`), false, 'hex is lowercase');
    assert.equal(isAssetId(`sha256:${'a'.repeat(63)}`), false);
    assert.equal(isAssetId('../../etc/passwd'), false);
    assert.equal(isAssetId(undefined), false);
  });

  it('produces a URL the profile validator already accepts', () => {
    /* An uploaded asset and a merchant's own external URL must travel
     * through exactly one validation path, or the two diverge. */
    const url = assetUrl('aaliareef', `sha256:${'a'.repeat(64)}`);
    assert.equal(url.startsWith('/api/opencommerce/core/merchants/aaliareef/assets/'), true);
    assert.equal(normalizeMediaUrl(url), url);
  });

  it('escapes a merchant id rather than interpolating it raw', () => {
    const url = assetUrl('a/../b', `sha256:${'a'.repeat(64)}`);
    assert.equal(url.includes('a/../b'), false, 'path traversal must not survive into the URL');
  });
});
