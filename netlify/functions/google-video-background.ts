import { startBackground } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { endPickerSession } from '../lib/googleImport'
import { withGoogle } from '../lib/withGoogle'
import { copyVideos } from '../lib/videos'
import { isUuid } from '../lib/uuid'

/** Copies the videos of an import, whose stills are in the album already. If they take too long, it starts another run. */
export default withGoogle(async (context, { jobId }) => {
  if (!isUuid(jobId)) return refuse(400, 'bad-request', 'The job is missing')
  const { admin, user, request } = context
  const { data: job } = await admin.from('import_jobs').select('session_id')
    .eq('owner_id', user.id).eq('id', jobId).maybeSingle().throwOnError()
  if (!job) return json(200, {})
  if (await copyVideos(context, jobId, job.session_id)) await endPickerSession(context, job.session_id)
  else await startBackground(request, 'google-video-background', { jobId })
  return json(200, {})
})
