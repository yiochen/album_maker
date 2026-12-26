import type { GooglePickedAnswer } from '../../src/types/server'
import { json, refuse } from '../lib/auth'
import { getGoogleToken, GoogleRefusedError, isGoogleAddress, listPickedPhotos, readPickerSession } from '../lib/google'
import { withGoogle } from '../lib/withGoogle'

/**
 * Lets the device get small versions of the picked photos from Google by itself, which is much faster
 * than waiting for the import. This is the only function that gives a token to the browser: the
 * user's own, which runs out within an hour and only reads what they have picked.
 */
export default withGoogle(async ({ admin, user }, { sessionId }) => {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 500) {
    return refuse(400, 'bad-request', 'The session is missing')
  }
  const answer = (content: GooglePickedAnswer) => json(200, content)
  try {
    const token = await getGoogleToken(admin, user.id)
    if (!(await readPickerSession(token, sessionId)).mediaItemsSet) return answer({ status: 'picking' })
    const photos = await listPickedPhotos(token, sessionId)
    return answer({
      status: 'picked',
      token,
      // The device sends the token to these addresses.
      photos: photos.filter(({ baseUrl }) => isGoogleAddress(baseUrl)).map(({ takenAt, ...photo }) => ({
        ...photo, ...(takenAt && { createdAt: Date.parse(takenAt) }),
      })),
    })
  } catch (error) {
    if (error instanceof GoogleRefusedError) return answer({ status: 'expired' })
    throw error
  }
})
