/**
 * Default Hasher backed by the standard Web Crypto API.
 *
 * Requires a runtime exposing `globalThis.crypto.subtle` — Node 20+, modern
 * browsers, and edge runtimes all qualify. There is no `node:crypto` import
 * and no crypto dependency, so core stays runtime-neutral.
 */

import type { Hasher } from '../ports/hasher.ts';

const HEX = '0123456789abcdef';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    out += HEX[(byte >> 4) & 0x0f];
    out += HEX[byte & 0x0f];
  }
  return out;
}

function subtle(): SubtleCrypto {
  const webcrypto = globalThis.crypto;
  if (!webcrypto || typeof webcrypto.subtle?.digest !== 'function') {
    throw new Error(
      'Web Crypto (globalThis.crypto.subtle) is unavailable. Provide a Hasher implementation explicitly.',
    );
  }
  return webcrypto.subtle;
}

export const webCryptoHasher: Hasher = {
  async sha256Hex(bytes: Uint8Array): Promise<string> {
    // Copy into a standalone ArrayBuffer so views over pooled buffers are safe.
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const digest = await subtle().digest('SHA-256', buffer);
    return toHex(new Uint8Array(digest));
  },
};
