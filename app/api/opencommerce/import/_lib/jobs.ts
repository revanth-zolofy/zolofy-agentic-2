/* ------------------------------------------------------------------ */
/*  In-memory crawl job store (server-only).                           */
/*                                                                     */
/*  Scraped markdown lives here between the crawl and extract steps    */
/*  and is never serialized to the client — status responses carry     */
/*  page summaries (url, title, hash, size) only.                      */
/*                                                                     */
/*  Phase 1 scope: single-process (next dev / next start). A shared    */
/*  store (Redis/Convex) is the swap seam for multi-instance deploys.  */
/* ------------------------------------------------------------------ */

import { createHash, randomUUID } from 'crypto';
import type { ScrapedPage } from './provider';

export type PageResult = {
  url: string;
  title?: string;
  contentHash: string;
  chars: number;
  ok: boolean;
  error?: string;
  /** server-side only — stripped from all API responses */
  markdown?: string;
  fetchedAt?: string;
};

export type ImportJob = {
  id: string;
  domain: string;
  siteUrl: string;
  status: 'running' | 'complete' | 'failed';
  error?: string;
  total: number;
  pages: PageResult[];
  createdAt: number;
};

const TTL_MS = 30 * 60 * 1000;

/* survive dev-server HMR module reloads */
const g = globalThis as unknown as { __ocImportJobs?: Map<string, ImportJob> };
const store: Map<string, ImportJob> = (g.__ocImportJobs ??= new Map());

function sweep() {
  const now = Date.now();
  for (const [id, job] of store) {
    if (now - job.createdAt > TTL_MS) store.delete(id);
  }
}

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function createJob(domain: string, siteUrl: string, total: number): ImportJob {
  sweep();
  const job: ImportJob = {
    id: randomUUID(),
    domain,
    siteUrl,
    status: 'running',
    total,
    pages: [],
    createdAt: Date.now(),
  };
  store.set(job.id, job);
  return job;
}

export function getJob(id: string): ImportJob | null {
  sweep();
  return store.get(id) ?? null;
}

export function recordPage(job: ImportJob, page: ScrapedPage): void {
  job.pages.push({
    url: page.url,
    title: page.title,
    contentHash: sha256(page.markdown),
    chars: page.markdown.length,
    ok: true,
    markdown: page.markdown,
    fetchedAt: page.fetchedAt,
  });
}

export function recordFailure(job: ImportJob, url: string, error: string): void {
  job.pages.push({ url, contentHash: '', chars: 0, ok: false, error });
}

/** Client-safe view — no markdown. */
export function jobStatus(job: ImportJob) {
  return {
    jobId: job.id,
    status: job.status,
    error: job.error,
    total: job.total,
    completed: job.pages.length,
    pages: job.pages.map(({ url, title, contentHash, chars, ok, error }) => ({
      url, title, contentHash, chars, ok, error,
    })),
  };
}
