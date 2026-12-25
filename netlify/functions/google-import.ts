import type { GoogleImportAnswer } from '../../src/types/server'
import { startBackground } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { getGoogleToken, GoogleRefusedError, readPickerSession } from '../lib/google'
import { createJob, findJob, readProgress } from '../lib/importJobs'
import { isStalled } from '../lib/jobRuns'
import { withGoogle } from '../lib/withGoogle'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * Imports what the user picks in a picker session into an album. The first call starts the background
 * function, which waits for the end of picking and does the rest. The app can be closed after that.
 * While it is open, it calls this again and again to learn the progress. That also starts the
 * background function again if it has died.
 */
export default withGoogle(async (context, { sessionId, albumId }) => {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 500) {
    return refuse(400, 'bad-request', 'The session is missing')
  }
  // Older versions of the app don't send the album.
  if (albumId !== undefined && (typeof albumId !== 'string' || !UUID.test(albumId))) {
    return refuse(400, 'bad-request', 'This is not an album')
  }
  const { admin, user, request } = context
  const answer = (content: GoogleImportAnswer) => json(200, content)

  let job = await findJob(context, sessionId)
  if (!job) {
    try {
      const session = await readPickerSession(await getGoogleToken(admin, user.id), sessionId)
      job = await createJob(context, { ...session, id: sessionId }, albumId ?? null)
    } catch (error) {
      if (error instanceof GoogleRefusedError) return answer({ status: 'expired' })
      throw error
    }
  }
  if (isStalled(job)) await startBackground(request, 'google-import-background', { jobId: job.id })
  return answer(await readProgress(context, job))
})
