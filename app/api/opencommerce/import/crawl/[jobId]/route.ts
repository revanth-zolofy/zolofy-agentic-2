/* GET /api/opencommerce/import/crawl/[jobId] — crawl progress.
 * Returns page summaries only; scraped markdown never leaves the server. */

import { NextResponse } from 'next/server';
import { getJob, jobStatus } from '../../_lib/jobs';
import { errorResponse } from '../../_lib/respond';
import { requireAuth, ImportError } from '../../_lib/security';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ jobId: string }> },
) {
  try {
    requireAuth(req);
    const { jobId } = await params;
    const job = getJob(jobId);
    if (!job) throw new ImportError(404, 'job_not_found', 'Unknown or expired import job.');
    return NextResponse.json(jobStatus(job));
  } catch (e) {
    return errorResponse(e);
  }
}
