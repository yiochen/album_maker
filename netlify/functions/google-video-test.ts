import { MAX_TEST_VIDEOS, type VideoCopyAnswer, type VideoListAnswer } from '../../src/types/videoTest'
import { startBackground } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { getGoogleToken, GoogleRefusedError, listPickedVideos, readPickerSession } from '../lib/google'
import { isSlot, isVersion, slotNames, VERSIONS, type CopyNote } from '../lib/videoTest'
import { withGoogle } from '../lib/withGoogle'

const URL_SECONDS = 60 * 60

/** Only for the video test on a deploy preview, not for master. */
export default withGoogle(async (context, { action, sessionId, slot, version, runId, baseUrl }) => {
  const { admin, user, storage, request } = context
  const files = storage.exports

  if (action === 'list' && typeof sessionId === 'string' && sessionId) {
    try {
      const token = await getGoogleToken(admin, user.id)
      if (!(await readPickerSession(token, sessionId)).mediaItemsSet) return json(200, { status: 'picking' } satisfies VideoListAnswer)
      const videos = (await listPickedVideos(token, sessionId)).slice(0, MAX_TEST_VIDEOS)
      return json(200, { status: 'picked', token, videos } satisfies VideoListAnswer)
    } catch (error) {
      if (error instanceof GoogleRefusedError) return refuse(400, 'bad-request', error.message)
      throw error
    }
  }

  if (action === 'copy' && isSlot(slot) && isVersion(version) && typeof runId === 'string' && typeof baseUrl === 'string') {
    await startBackground(request, 'google-video-test-background', { slot, version, runId, baseUrl })
    return json(200, {})
  }

  if (action === 'check' && isSlot(slot) && isVersion(version)) {
    const names = slotNames(slot, version)
    // There is no note before the first copy has ended.
    const note = await files.read(user.id, names.note).then((data) => JSON.parse(data.toString()) as CopyNote, () => null)
    if (!note || note.runId !== runId) return json(200, { status: 'running' } satisfies VideoCopyAnswer)
    if (note.error) return json(200, { status: 'failed', error: note.error } satisfies VideoCopyAnswer)
    const url = await files.signDownload(user.id, names.video, URL_SECONDS, 'video')
    return json(200, { status: 'done', url, bytes: note.bytes, mimeType: note.mimeType, ms: note.ms } satisfies VideoCopyAnswer)
  }

  if (action === 'delete') {
    const names = Array.from({ length: MAX_TEST_VIDEOS }, (_, index) => VERSIONS.flatMap((each) => Object.values(slotNames(index, each)))).flat()
    await Promise.all(names.map((name) => files.remove(user.id, name)))
    return json(200, {})
  }

  return refuse(400, 'bad-request', 'Unknown request')
})
