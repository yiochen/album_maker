import type { ExportListAnswer } from '../../src/types/server'
import { startBackground, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { describeExport, listExports } from '../lib/exports'
import { isStalled } from '../lib/jobRuns'
import { isUuid } from '../lib/uuid'

/** Lists the exports of an album. Also starts those again whose background function has died. */
export default withAssets(async (context, { albumId }) => {
  if (!isUuid(albumId)) return refuse(400, 'bad-request', 'The album is missing')
  const jobs = await listExports(context, albumId)
  for (const job of jobs) {
    if (isStalled(job)) await startBackground(context.request, 'export-run-background', { jobId: job.id })
  }
  return json(200, { exports: await Promise.all(jobs.map((job) => describeExport(context, job))) } satisfies ExportListAnswer)
})
