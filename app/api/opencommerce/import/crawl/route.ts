/* POST /api/opencommerce/import/crawl — start an async crawl of selected pages.
 * Returns a jobId; poll GET /crawl/[jobId] for progress. Scraped content
 * stays server-side in the job store. */

import { NextResponse } from 'next/server';
import { getProvider } from '../_lib/provider';
import { createJob, recordFailure, recordPage, type ImportJob } from '../_lib/jobs';
import { errorResponse } from '../_lib/respond';
import { assertPublicHttpUrl, normalizeHost, requireAuth, sameDomain, ImportError } from '../_lib/security';

export const runtime = 'nodejs';

const MAX_PAGES = 10;

async function processJob(job: ImportJob, urls: string[]): Promise<void> {
  const provider = getProvider();
  try {
    /* small concurrency to stay polite and inside provider rate limits */
    const queue = [...urls];
    const workers = Array.from({ length: 2 }, async () => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        try {
          const page = await provider.scrapePage(url);
          recordPage(job, page);
        } catch (e) {
          recordFailure(job, url, e instanceof Error ? e.message : 'scrape failed');
        }
      }
    });
    await Promise.all(workers);
    job.status = job.pages.some((p) => p.ok) ? 'complete' : 'failed';
    if (job.status === 'failed') job.error = 'Every selected page failed to crawl.';
  } catch (e) {
    job.status = 'failed';
    job.error = e instanceof Error ? e.message : 'crawl failed';
  }
}

export async function POST(req: Request) {
  try {
    requireAuth(req);
    const body = await req.json().catch(() => null) as { url?: string; pages?: string[] } | null;
    if (!body?.url) throw new ImportError(400, 'missing_url', 'The site URL is required.');
    if (!Array.isArray(body.pages) || body.pages.length === 0) {
      throw new ImportError(400, 'missing_pages', 'Select at least one page to import.');
    }
    if (body.pages.length > MAX_PAGES) {
      throw new ImportError(400, 'too_many_pages', `Imports are capped at ${MAX_PAGES} pages.`);
    }

    const target = await assertPublicHttpUrl(body.url);
    const domain = normalizeHost(target.hostname);

    const urls: string[] = [];
    for (const raw of body.pages) {
      let u: URL;
      try { u = new URL(raw); } catch {
        throw new ImportError(400, 'invalid_page', `"${raw}" is not a valid URL.`);
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        throw new ImportError(400, 'invalid_page', `"${raw}" must be http or https.`);
      }
      if (!sameDomain(domain, u)) {
        throw new ImportError(400, 'foreign_page', `"${raw}" is outside ${domain} — selected pages must belong to the submitted domain.`);
      }
      u.hash = '';
      urls.push(u.toString());
    }

    const job = createJob(domain, target.toString(), urls.length);
    void processJob(job, urls);
    return NextResponse.json({ jobId: job.id, total: urls.length });
  } catch (e) {
    return errorResponse(e);
  }
}
