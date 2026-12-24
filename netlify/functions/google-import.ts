import type { GoogleImportAnswer } from '../../src/types/server'
import { startBackground } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { getGoogleToken, GoogleRefusedError, readPickerSession } from '../lib/google'
import { createJob, findJob, readProgress } from '../lib/importJobs'
import { isStalled } from '../lib/jobRuns'
import { withGoogle } from '../lib/withGoogle'

/**
 * Imports what the user picks in a picker session. The app calls it again and again: it waits for
 * the end of picking, starts the background function, starts it again if it has died, and tells the progress.
 */
export default withGoogle(async (context, { sessionId }) => {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 500) {
    return refuse(400, 'bad-request', 'The session is missing')
  }
  const { admin, user, request } = context
  const answer = (content: GoogleImportAnswer) => json(200, content)

  let job = await findJob(context, sessionId)
  if (!job) {
    try {
      const session = await readPickerSession(await getGoogleToken(admin, user.id), sessionId)
      if (!session.mediaItemsSet) return answer({ status: 'picking' })
    } catch (error) {
      if (error instanceof GoogleRefusedError) return answer({ status: 'expired' })
      throw error
    }
    job = await createJob(context, sessionId)
  }
  if (isStalled(job)) await startBackground(request, 'google-import-background', { jobId: job.id })
  return answer(await readProgress(context, job))
})
