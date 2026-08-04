/* POST /api/opencommerce/import/map — discover pages of a merchant site. */

import { NextResponse } from 'next/server';
import { getProvider } from '../_lib/provider';
import { errorResponse } from '../_lib/respond';
import { assertPublicHttpUrl, normalizeHost, requireAuth, sameDomain, ImportError } from '../_lib/security';

export const runtime = 'nodejs';

const BINARY_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|mp4|mp3|css|js|woff2?)$/i;
const MAX_LISTED = 60;

export async function POST(req: Request) {
  try {
    requireAuth(req);
    const body = await req.json().catch(() => null) as { url?: string } | null;
    if (!body?.url) throw new ImportError(400, 'missing_url', 'A website URL is required.');

    const target = await assertPublicHttpUrl(body.url);
    const domain = normalizeHost(target.hostname);

    const links = await getProvider().mapSite(target.toString());

    const seen = new Set<string>();
    const pages: { url: string; title?: string }[] = [];
    for (const link of links) {
      let u: URL;
      try { u = new URL(link.url); } catch { continue; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      if (!sameDomain(domain, u)) continue;
      if (BINARY_EXT.test(u.pathname)) continue;
      u.hash = '';
      const key = u.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      pages.push({ url: key, title: link.title });
      if (pages.length >= MAX_LISTED) break;
    }
    if (pages.length === 0) {
      pages.push({ url: target.toString() });
    }
    return NextResponse.json({ domain, pages });
  } catch (e) {
    return errorResponse(e);
  }
}
