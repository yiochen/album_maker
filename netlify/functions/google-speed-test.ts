import type { SpeedTestAnswer } from '../../src/types/speedTest'
import { json, refuse } from '../lib/auth'
import { fetchSmallPhoto, getGoogleToken, GoogleRefusedError, listPickedPhotos, readPickerSession } from '../lib/google'
import { withGoogle } from '../lib/withGoogle'

/**
 * Only for the speed test on a deploy preview, not for master. Gives the user's own access token to
 * the browser, to find out whether that can get small versions of photos from Google by itself.
 * With `baseUrl`, it passes one small photo through instead, which is the alternative.
 */
export default withGoogle(async ({ admin, user }, { sessionId, baseUrl }) => {
  const token = await getGoogleToken(admin, user.id)
  try {
    if (typeof baseUrl === 'string') {
      const photo = await fetchSmallPhoto(token, baseUrl)
      return new Response(photo.body, {
        headers: { 'Content-Type': photo.headers.get('Content-Type') ?? 'application/octet-stream', 'Cache-Control': 'no-store' },
      })
    }
    if (typeof sessionId !== 'string' || !sessionId) return refuse(400, 'bad-request', 'The session is missing')
    const { mediaItemsSet } = await readPickerSession(token, sessionId)
    if (!mediaItemsSet) return json(200, { status: 'picking' } satisfies SpeedTestAnswer)
    const photos = await listPickedPhotos(token, sessionId)
    return json(200, {
      status: 'picked', token, photos: photos.map(({ id, filename, baseUrl: address }) => ({ id, filename, baseUrl: address })),
    } satisfies SpeedTestAnswer)
  } catch (error) {
    if (error instanceof GoogleRefusedError) return refuse(400, 'bad-request', error.message)
    throw error
  }
})
