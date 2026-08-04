/* ------------------------------------------------------------------ */
/*  Ingestion provider boundary.                                       */
/*                                                                     */
/*  Firecrawl is the only implementation today; the interface exists   */
/*  so another provider (e.g. Exa) can be added without touching       */
/*  routes, extraction, or UI. Server-only — API keys and scraped      */
/*  content never reach the client.                                    */
/* ------------------------------------------------------------------ */

import { ImportError } from './security';

export type ScrapedPage = {
  url: string;
  title?: string;
  markdown: string;
  fetchedAt: string;
};

export interface IngestionProvider {
  readonly id: string;
  /** Discover pages of a site. */
  mapSite(url: string): Promise<{ url: string; title?: string }[]>;
  /** Scrape one page to markdown. */
  scrapePage(url: string): Promise<ScrapedPage>;
}

/* ── shared fetch with timeout + retry ── */

/* Ingestion (crawl) timeout only. Independent of the inference timeout in
 * ./extraction-provider.ts — a page fetch that stalls for 30s is dead, whereas
 * a structured extraction legitimately runs far longer. Do not unify these. */
const TIMEOUT_MS = 30_000;
const RETRIES = 2;

async function fetchJson(url: string, init: RequestInit, attempt = 0): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (res.status === 429 || res.status >= 500) {
      if (attempt < RETRIES) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        return fetchJson(url, init, attempt + 1);
      }
      throw new ImportError(502, 'provider_unavailable',
        `Ingestion provider returned ${res.status} after ${RETRIES + 1} attempts.`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new ImportError(502, 'provider_auth', 'Ingestion provider rejected the API key.');
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new ImportError(502, 'provider_error',
        `Ingestion provider error ${res.status}: ${body.slice(0, 200)}`);
    }
    return await res.json();
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (attempt < RETRIES) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      return fetchJson(url, init, attempt + 1);
    }
    const reason = e instanceof Error && e.name === 'AbortError' ? 'timed out' : 'failed';
    throw new ImportError(502, 'provider_unreachable', `Ingestion provider request ${reason}.`);
  } finally {
    clearTimeout(timer);
  }
}

/* ── Firecrawl ── */

class FirecrawlProvider implements IngestionProvider {
  readonly id = 'firecrawl';

  private base(): string {
    return process.env.FIRECRAWL_API_BASE || 'https://api.firecrawl.dev/v2';
  }

  private headers(): Record<string, string> {
    const key = process.env.FIRECRAWL_API_KEY;
    if (!key) {
      throw new ImportError(503, 'provider_not_configured',
        'FIRECRAWL_API_KEY is not set. Configure it to run live imports.');
    }
    return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  }

  async mapSite(url: string): Promise<{ url: string; title?: string }[]> {
    const body = await fetchJson(`${this.base()}/map`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ url, limit: 100 }),
    }) as { links?: unknown[]; results?: unknown[] };
    const raw = body.links ?? body.results ?? [];
    const out: { url: string; title?: string }[] = [];
    for (const item of raw) {
      if (typeof item === 'string') out.push({ url: item });
      else if (item && typeof item === 'object' && 'url' in item) {
        const o = item as { url: string; title?: string };
        out.push({ url: o.url, title: o.title });
      }
    }
    return out;
  }

  async scrapePage(url: string): Promise<ScrapedPage> {
    const body = await fetchJson(`${this.base()}/scrape`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
    }) as { data?: { markdown?: string; metadata?: { title?: string; sourceURL?: string } }; markdown?: string };
    const markdown = body.data?.markdown ?? body.markdown ?? '';
    if (!markdown.trim()) {
      throw new ImportError(502, 'empty_page', `No content extracted from ${url}.`);
    }
    return {
      url: body.data?.metadata?.sourceURL ?? url,
      title: body.data?.metadata?.title,
      markdown,
      fetchedAt: new Date().toISOString(),
    };
  }
}

const providers: Record<string, IngestionProvider> = {
  firecrawl: new FirecrawlProvider(),
};

export function getProvider(id = 'firecrawl'): IngestionProvider {
  const p = providers[id];
  if (!p) throw new ImportError(400, 'unknown_provider', `Unknown ingestion provider "${id}".`);
  return p;
}
