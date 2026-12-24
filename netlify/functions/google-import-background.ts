import { startBackground } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { runImport } from '../lib/googleImport'
import { withGoogle } from '../lib/withGoogle'

/** Imports the photos of a job. If they are too many for one run, it starts another one. */
export default withGoogle(async (context, { jobId }) => {
  if (typeof jobId !== 'string') return refuse(400, 'bad-request', 'The job is missing')
  if (await runImport(context, jobId) === 'unfinished') {
    await startBackground(context.request, 'google-import-background', { jobId })
  }
  return json(200, {})
})
