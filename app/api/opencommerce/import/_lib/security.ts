/* ------------------------------------------------------------------ */
/*  Server-only security helpers for the import pipeline.              */
/*  - merchant auth (shared admin secret, checked server-side)         */
/*  - SSRF guards: http/https only, public hosts only                  */
/*  - domain restriction for selected pages                            */
/* ------------------------------------------------------------------ */

import { createHash, timingSafeEqual } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';

export class ImportError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

/* ── auth ── */

export function requireAuth(req: Request): void {
  /* SERVER-ONLY, with no `NEXT_PUBLIC_` fallback.
   *
   * This used to fall back to `NEXT_PUBLIC_ADMIN_PASSWORD`. Anything with
   * that prefix is inlined into the client bundle at build time, so on a
   * deployment relying on the fallback the "secret" guarding this
   * SSRF-capable import pipeline was readable by viewing source. A
   * missing secret must fail closed instead. */
  const secret = process.env.OC_IMPORT_PASSWORD;
  if (!secret) {
    throw new ImportError(503, 'auth_not_configured',
      'Import auth is not configured. Set the server-only OC_IMPORT_PASSWORD in the environment.');
  }
  const provided = req.headers.get('x-oc-import-key') ?? '';
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(secret).digest();
  if (!timingSafeEqual(a, b)) {
    throw new ImportError(401, 'unauthorized', 'Invalid merchant access key.');
  }
}

/* ── SSRF guards ── */

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
  const [a, b] = parts;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||       // CGNAT
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224                                     // multicast/reserved
  );
}

function isPrivateIPv6(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd')) return true;
  if (v.startsWith('::ffff:')) return isPrivateIPv4(v.slice(7));
  return false;
}

function isPrivateIP(ip: string): boolean {
  return isIP(ip) === 4 ? isPrivateIPv4(ip) : isPrivateIPv6(ip);
}

const BLOCKED_HOST = /^(localhost|.*\.(localhost|local|internal|home|lan|corp|intranet))$/i;

/** Validate a target URL: http/https, public hostname, publicly-resolving DNS.
 *  Throws ImportError(400) otherwise. Returns the parsed URL. */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.includes('://') ? raw : `https://${raw}`);
  } catch {
    throw new ImportError(400, 'invalid_url', `"${raw}" is not a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ImportError(400, 'invalid_scheme', 'Only http and https URLs are allowed.');
  }
  const host = url.hostname;
  if (BLOCKED_HOST.test(host) || !host.includes('.')) {
    throw new ImportError(400, 'blocked_host', `"${host}" is not a public hostname.`);
  }
  if (isIP(host)) {
    if (isPrivateIP(host)) throw new ImportError(400, 'private_target', `"${host}" resolves to a private network.`);
    return url;
  }
  try {
    const addrs = await lookup(host, { all: true });
    if (addrs.length === 0 || addrs.some((a) => isPrivateIP(a.address))) {
      throw new ImportError(400, 'private_target', `"${host}" resolves to a private or reserved network.`);
    }
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError(400, 'unresolvable_host', `"${host}" could not be resolved.`);
  }
  return url;
}

/* ── domain restriction ── */

export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

/** True when `candidate`'s hostname equals — or is a subdomain of — the submitted domain. */
export function sameDomain(submitted: string, candidate: URL): boolean {
  const base = normalizeHost(submitted);
  const host = normalizeHost(candidate.hostname);
  return host === base || host.endsWith(`.${base}`);
}
