/* POST /api/opencommerce/import/extract — structured extraction over a
 * completed crawl job. Reads scraped content server-side; returns a draft
 * ImportResult with per-field provenance (source url/title/excerpt/hash). */

import { NextResponse } from 'next/server';
import { runExtraction } from '../_lib/extract';
import { getJob } from '../_lib/jobs';
import { errorResponse } from '../_lib/respond';
import { requireAuth, ImportError } from '../_lib/security';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    requireAuth(req);
    const body = await req.json().catch(() => null) as { jobId?: string } | null;
    if (!body?.jobId) throw new ImportError(400, 'missing_job', 'jobId is required.');
    const job = getJob(body.jobId);
    if (!job) throw new ImportError(404, 'job_not_found', 'Unknown or expired import job.');
    if (job.status === 'running') throw new ImportError(409, 'job_running', 'Crawl is still in progress.');
    if (job.status === 'failed') throw new ImportError(422, 'job_failed', job.error ?? 'Crawl failed.');

    const result = await runExtraction(job);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
