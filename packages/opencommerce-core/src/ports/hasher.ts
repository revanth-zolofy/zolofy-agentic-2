/**
 * Hashing port.
 *
 * Core ships a Web Crypto implementation and depends on nothing. Other
 * runtimes may inject their own (HSM, FIPS module, worker offload) — the
 * direction is always provider -> core, never core -> provider.
 */

export interface Hasher {
  /** SHA-256 of `bytes`, returned as lowercase hex. */
  sha256Hex(bytes: Uint8Array): Promise<string>;
}
