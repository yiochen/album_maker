import { startBackground, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { runExport } from '../lib/exportRun'
import { isUuid } from '../lib/uuid'

/** Draws the pages of an export. If there are too many for one run, it starts another one. */
export default withAssets(async (context, { jobId }) => {
  if (!isUuid(jobId)) return refuse(400, 'bad-request', 'The export is missing')
  if (await runExport(context, jobId) === 'unfinished') {
    await startBackground(context.request, 'export-run-background', { jobId })
  }
  return json(200, {})
})
