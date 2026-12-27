import { json, refuse } from '../lib/auth'
import { getGoogleToken, openVideo } from '../lib/google'
import { isSlot, isVersion, slotNames, type CopyNote } from '../lib/videoTest'
import { withGoogle } from '../lib/withGoogle'

const MAX_VIDEO_BYTES = 500 * 1024 * 1024

/** Copies a video from Google to the storage, a part at a time. Only for the video test. */
export default withGoogle(async ({ admin, user, storage }, { slot, version, runId, baseUrl }) => {
  if (!isSlot(slot) || !isVersion(version) || typeof runId !== 'string' || typeof baseUrl !== 'string') return refuse(400, 'bad-request', 'Unknown video')
  const startedAt = Date.now()
  const names = slotNames(slot, version)
  const note: CopyNote = { runId, bytes: 0, mimeType: '', ms: 0 }
  try {
    const { body, headers } = await openVideo(await getGoogleToken(admin, user.id), baseUrl, version)
    note.mimeType = headers.get('Content-Type') ?? 'video/mp4'
    const count = async function* () {
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        note.bytes += chunk.length
        if (note.bytes > MAX_VIDEO_BYTES) throw new Error('The video is larger than 500 MB')
        yield Buffer.from(chunk)
      }
    }
    await storage.exports.writeLarge(user.id, names.video, note.mimeType, count())
  } catch (error) {
    console.error('Copying a test video failed:', error)
    note.error = error instanceof Error ? error.message : String(error)
  }
  note.ms = Date.now() - startedAt
  await storage.exports.write(user.id, names.note, Buffer.from(JSON.stringify(note)))
  return json(200, {})
})
