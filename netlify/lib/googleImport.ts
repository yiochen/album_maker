/**
 * The work of `google-import-background`: waits until the user has picked photos, gets them from Google,
 * stores them as assets, and adds them to the album. Of videos, it stores the still, and leaves the video to
 * `google-video-background`.
 */
import { createHash } from 'node:crypto'
import { MAX_ASSET_BYTES } from '../../src/types/server'
import { parseDurationMs } from '../../src/utils/duration'
import { addPhotosToAlbum } from './albumImport'
import { noteAsset, startBackground, storeDerivatives, sumDerivatives, touchAsset, type AssetContext } from './assets'
import { makeDerivatives, type Derivatives } from './derivatives'
import { deletePickerSession, downloadPhoto, getGoogleToken, GoogleRefusedError, listPickedPhotos, NotConnectedError, readPickerSession, type PickedPhoto } from './google'
import {
  addItems, deleteJob, failPendingItems, noteInAlbum, notePicked, readImportedPhotos, readPendingItems, updateItem, type ImportItem, type ImportJob,
} from './importJobs'
import { claimJob, type JobRun } from './jobRuns'
import { findStill, hasVideosToCopy, noteVideo } from './videos'

/** Netlify stops background functions after 15 minutes. No new photo is started after this time. */
const RUN_MS = 10 * 60_000
const MAX_ATTEMPTS = 3
const PARALLEL_PHOTOS = 3
const PICKING_CHECK_MS = 5000

/** The photo can't be imported, however often it is tried. */
class UnusablePhotoError extends Error {}

export interface StoredPhoto {
  assetId: string
  mimeType: string
  width: number
  height: number
}

let lastDecoding: Promise<unknown> = Promise.resolve()
/** Decoded photos are large, so there is only one in memory at a time. */
function decode(original: Buffer): Promise<Derivatives> {
  const decoding = lastDecoding.then(() => makeDerivatives(original)).catch((error) => {
    throw new UnusablePhotoError(`The photo can't be read: ${error}`)
  })
  lastDecoding = decoding.catch(() => undefined)
  return decoding
}

async function storePhoto(context: AssetContext, sourceImageId: string, original: Buffer): Promise<StoredPhoto> {
  const { user, admin, storage } = context
  const assetId = `sha256-${createHash('sha256').update(original).digest('hex')}`
  const { data: existing } = await admin.from('assets').select('status, mime_type, width, height')
    .eq('owner_id', user.id).eq('id', assetId).maybeSingle().throwOnError()
  if (existing?.status === 'deleting') throw new Error('The same photo is just being deleted')
  if (existing) await touchAsset(context, assetId)
  if (existing?.status === 'ready') {
    return { assetId, mimeType: existing.mime_type, width: existing.width, height: existing.height }
  }

  const derivatives = await decode(original)
  const { mimeType, width, height } = derivatives
  const values = { mime_type: mimeType, width, height, bytes: original.length }
  // `ready` comes last, when everything is stored.
  await admin.from('assets').upsert({
    owner_id: user.id, id: assetId, ...values, source_id: 'google-photos', source_image_id: sourceImageId,
  }, { onConflict: 'owner_id,id', ignoreDuplicates: true }).throwOnError()
  await storage.write(user.id, assetId, 'original', original, mimeType)
  await storeDerivatives(context, assetId, derivatives)
  await admin.from('assets').update({ ...values, status: 'ready' }).eq('owner_id', user.id).eq('id', assetId).throwOnError()
  await noteAsset(context, assetId, { derivative_bytes: sumDerivatives(derivatives) })
  return { assetId, mimeType, width, height }
}

async function importItem(context: AssetContext, job: ImportJob, item: ImportItem, photo: PickedPhoto | undefined): Promise<void> {
  const attempts = item.attempts + 1
  if (!photo || attempts > MAX_ATTEMPTS) {
    await updateItem(context, job.id, item.id, { status: 'failed' })
    return
  }
  await updateItem(context, job.id, item.id, { attempts })
  try {
    const token = await getGoogleToken(context.admin, context.user.id)
    const { assetId, mimeType, width, height } = (item.video && await findStill(context, item.id))
      ?? await storePhoto(context, item.id, await downloadPhoto(token, photo, MAX_ASSET_BYTES))
    if (item.video) await noteVideo(context, item.video.id, { sourceImageId: item.id, width, height })
    await updateItem(context, job.id, item.id, { status: 'done', asset_id: assetId, mime_type: mimeType, width, height })
  } catch (error) {
    if (error instanceof NotConnectedError) throw error
    console.error(`Importing a photo failed (attempt ${attempts}):`, error)
    const isHopeless = error instanceof UnusablePhotoError || error instanceof GoogleRefusedError || attempts >= MAX_ATTEMPTS
    if (isHopeless) await updateItem(context, job.id, item.id, { status: 'failed' })
  }
}

/** Waits until the user has finished in the picker, which may be long after the app was closed. */
async function waitForPick(context: AssetContext, { job, isLost }: JobRun<ImportJob>, deadline: number): Promise<'picked' | 'unfinished' | 'given-up'> {
  if (job.picked_at) return 'picked'
  while (Date.now() < deadline && !isLost()) {
    let checkMs = PICKING_CHECK_MS
    try {
      const session = await readPickerSession(await getGoogleToken(context.admin, context.user.id), job.session_id)
      if (session.mediaItemsSet) {
        await notePicked(context, job.id)
        return 'picked'
      }
      checkMs = Math.min(parseDurationMs(session.pollingConfig?.pollInterval) || PICKING_CHECK_MS, PICKING_CHECK_MS)
    } catch (error) {
      // The session has run out. The app finds that out by itself.
      if (error instanceof GoogleRefusedError && error.status === 404) return 'given-up'
      if (error instanceof NotConnectedError) {
        // The next call from the app then asks to sign in again.
        await deleteJob(context, job.id)
        throw error
      }
      console.warn('The picker session was not read:', error)
    }
    if (Date.now() > Date.parse(job.picking_ends_at)) return 'given-up'
    await new Promise((resolve) => setTimeout(resolve, checkMs))
  }
  return 'unfinished'
}

/** @returns Whether everything is over, and not left to another run. */
async function importPhotos(context: AssetContext, { job, isLost }: JobRun<ImportJob>, deadline: number): Promise<boolean> {
  // Asked for in each run, because the addresses only work for an hour.
  const photos = await listPickedPhotos(await getGoogleToken(context.admin, context.user.id), job.session_id)
  await addItems(context, job.id, photos)
  const picked = new Map(photos.map((photo) => [photo.id, photo]))

  for (;;) {
    const queue = await readPendingItems(context, job.id)
    if (queue.length === 0) return true
    const work = async () => {
      while (queue.length > 0 && Date.now() < deadline && !isLost()) {
        const item = queue.shift()!
        await importItem(context, job, item, picked.get(item.id))
      }
    }
    const results = await Promise.allSettled(Array.from({ length: PARALLEL_PHOTOS }, work))
    const failure = results.find((result) => result.status === 'rejected')
    if (failure) throw failure.reason
    if (Date.now() >= deadline || isLost()) return false
  }
}

async function addToAlbum(context: AssetContext, job: ImportJob): Promise<void> {
  if (!job.album_id) return
  if (await addPhotosToAlbum(context, job.album_id, await readImportedPhotos(context, job))) await noteInAlbum(context, job.id)
}

export async function endPickerSession(context: AssetContext, sessionId: string): Promise<void> {
  await getGoogleToken(context.admin, context.user.id)
    .then((token) => deletePickerSession(token, sessionId))
    // It runs out by itself.
    .catch((error) => console.warn('The picker session was not deleted:', error))
}

/** Works on a job until it is done or time is up. Does nothing if another run is on it. */
export async function runImport(context: AssetContext, jobId: string): Promise<'over' | 'unfinished'> {
  const run = await claimJob<ImportJob>(context, 'import_jobs', jobId)
  if (!run) return 'over'
  try {
    const deadline = Date.now() + (Number(process.env.TEST_IMPORT_RUN_MS) || RUN_MS)
    const picking = await waitForPick(context, run, deadline)
    if (run.isLost()) return 'over'
    if (picking === 'given-up') {
      run.abandon()
      await deleteJob(context, jobId)
      return 'over'
    }
    const isDone = picking === 'picked' && await importPhotos(context, run, deadline)
    if (run.isLost()) return 'over'
    if (isDone) {
      await addToAlbum(context, run.job)
      // Copying videos takes long, and only choosing frames needs them. It ends the session as well.
      if (await hasVideosToCopy(context, jobId)) await startBackground(context.request, 'google-video-background', { jobId })
      else await endPickerSession(context, run.job.session_id)
    }
    await run.end(isDone ? 'done' : 'running')
    return isDone ? 'over' : 'unfinished'
  } catch (error) {
    // Without access or without the session, nothing more can be imported.
    if (error instanceof NotConnectedError || error instanceof GoogleRefusedError) {
      await failPendingItems(context, jobId)
      await addToAlbum(context, run.job)
      await run.end('done')
    } else {
      run.abandon()
    }
    throw error
  }
}
