/** Puts the finished pages of an export into a new album in the user's Google Photos. */
import type { GoogleExportProblem } from '../../src/types/server'
import type { AssetContext } from './assets'
import { pageName, type ExportItem, type ExportJob } from './exports'
import {
  addToGoogleAlbum, createGoogleAlbum, forgetGoogle, getGoogleToken, GoogleRefusedError, NotConnectedError, uploadToGoogle,
} from './google'
import type { JobRun } from './jobRuns'

/** Sent at the same time. All of them are in memory, and a PNG of a spread can have 60 MB. */
const PAGES_AT_ONCE = 3

function toProblem(error: unknown): GoogleExportProblem | null {
  if (error instanceof NotConnectedError) return 'not-connected'
  return error instanceof GoogleRefusedError ? 'refused' : null
}

/**
 * Goes on where the last run stopped. The pages are added in order, because Google puts each one at the
 * end. If a run dies right after adding pages, they are added again: Google can't be asked what is in
 * the album without more access.
 */
export async function addToGooglePhotos(
  { admin, user, storage }: AssetContext, { job, checkIsLost }: JobRun<ExportJob>, items: ExportItem[], deadline: number,
): Promise<'unfinished' | 'lost' | { addedCount: number; problem: GoogleExportProblem | null }> {
  const mimeType = job.format === 'png' ? 'image/png' : 'image/jpeg'
  const waiting = items.filter(({ google_item_id: googleId }) => !googleId)
  let addedCount = items.length - waiting.length
  try {
    let albumId = job.google_album_id
    for (let start = 0; start < waiting.length; start += PAGES_AT_ONCE) {
      // At least once, so that every run gets on.
      if (start > 0 && Date.now() >= deadline) return 'unfinished'
      if (await checkIsLost()) return 'lost'
      const token = await getGoogleToken(admin, user.id)
      if (!albumId) {
        const album = await createGoogleAlbum(token, job.name)
        albumId = album.id
        await admin.from('export_jobs').update({ google_album_id: album.id, google_album_url: album.url }).eq('id', job.id).throwOnError()
      }
      const batch = waiting.slice(start, start + PAGES_AT_ONCE)
      const files = await Promise.all(batch.map(async ({ position, filename }) => ({
        uploadToken: await uploadToGoogle(token, await storage.exports.read(user.id, pageName(job.id, position)), mimeType),
        fileName: filename,
      })))
      const { ids, isStorageFull } = await addToGoogleAlbum(token, albumId, files)
      for (const [index, id] of ids.entries()) {
        await admin.from('export_items').update(id ? { google_item_id: id } : { status: 'failed' })
          .eq('job_id', job.id).eq('position', batch[index].position).throwOnError()
        if (id) addedCount += 1
      }
      if (isStorageFull) return { addedCount, problem: 'storage-full' }
    }
    return { addedCount, problem: items.length > 0 && addedCount === 0 ? 'refused' : null }
  } catch (error) {
    const problem = toProblem(error)
    // Google is busy or can't be reached. The export is taken up again later.
    if (!problem) throw error
    console.error('Google Photos did not take an export:', error)
    // So that the app asks to sign in again, even if the token looks fine.
    if (problem === 'not-connected') await forgetGoogle(admin, user.id)
    return { addedCount, problem }
  }
}
