/** The work of `google-import-background`: gets picked photos from Google and stores them as assets. */
import { createHash } from 'node:crypto'
import { MAX_ASSET_BYTES } from '../../src/types/server'
import { noteAsset, storeDerivatives, sumDerivatives, touchAsset, type AssetContext } from './assets'
import { makeDerivatives, type Derivatives } from './derivatives'
import { deletePickerSession, downloadPhoto, getGoogleToken, GoogleRefusedError, listPickedPhotos, NotConnectedError } from './google'
import {
  addItems, failPendingItems, readPendingItems, updateItem, type ImportItem, type ImportJob,
} from './importJobs'
import { claimJob, type JobRun } from './jobRuns'

/** Netlify stops background functions after 15 minutes. No new photo is started after this time. */
const RUN_MS = 10 * 60_000
const MAX_ATTEMPTS = 3
const PARALLEL_PHOTOS = 3

/** The photo can't be imported, however often it is tried. */
class UnusablePhotoError extends Error {}

interface StoredPhoto {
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

async function importItem(context: AssetContext, job: ImportJob, item: ImportItem, baseUrl: string | undefined): Promise<void> {
  const attempts = item.attempts + 1
  if (!baseUrl || attempts > MAX_ATTEMPTS) {
    await updateItem(context, job.id, item.id, { status: 'failed' })
    return
  }
  await updateItem(context, job.id, item.id, { attempts })
  try {
    const token = await getGoogleToken(context.admin, context.user.id)
    const { assetId, mimeType, width, height } = await storePhoto(context, item.id, await downloadPhoto(token, baseUrl, MAX_ASSET_BYTES))
    await updateItem(context, job.id, item.id, { status: 'done', asset_id: assetId, mime_type: mimeType, width, height })
  } catch (error) {
    if (error instanceof NotConnectedError) throw error
    console.error(`Importing a photo failed (attempt ${attempts}):`, error)
    const isHopeless = error instanceof UnusablePhotoError || error instanceof GoogleRefusedError || attempts >= MAX_ATTEMPTS
    if (isHopeless) await updateItem(context, job.id, item.id, { status: 'failed' })
  }
}

/** @returns Whether everything is over, and not left to another run. */
async function importPhotos(context: AssetContext, { job, isLost }: JobRun<ImportJob>): Promise<boolean> {
  const deadline = Date.now() + (Number(process.env.TEST_IMPORT_RUN_MS) || RUN_MS)
  // Asked for in each run, because the addresses only work for an hour.
  const photos = await listPickedPhotos(await getGoogleToken(context.admin, context.user.id), job.session_id)
  await addItems(context, job.id, photos)
  const baseUrls = new Map(photos.map(({ id, baseUrl }) => [id, baseUrl]))

  for (;;) {
    const queue = await readPendingItems(context, job.id)
    if (queue.length === 0) return true
    const work = async () => {
      while (queue.length > 0 && Date.now() < deadline && !isLost()) {
        const item = queue.shift()!
        await importItem(context, job, item, baseUrls.get(item.id))
      }
    }
    const results = await Promise.allSettled(Array.from({ length: PARALLEL_PHOTOS }, work))
    const failure = results.find((result) => result.status === 'rejected')
    if (failure) throw failure.reason
    if (Date.now() >= deadline || isLost()) return false
  }
}

/** Works on a job until it is done or time is up. Does nothing if another run is on it. */
export async function runImport(context: AssetContext, jobId: string): Promise<'over' | 'unfinished'> {
  const run = await claimJob<ImportJob>(context, 'import_jobs', jobId)
  if (!run) return 'over'
  try {
    const isDone = await importPhotos(context, run)
    if (run.isLost()) return 'over'
    if (isDone) {
      await getGoogleToken(context.admin, context.user.id)
        .then((token) => deletePickerSession(token, run.job.session_id))
        // It runs out by itself.
        .catch((error) => console.warn('The picker session was not deleted:', error))
    }
    await run.end(isDone ? 'done' : 'running')
    return isDone ? 'over' : 'unfinished'
  } catch (error) {
    // Without access or without the session, nothing more can be imported.
    if (error instanceof NotConnectedError || error instanceof GoogleRefusedError) {
      await failPendingItems(context, jobId)
      await run.end('done')
    } else {
      run.abandon()
    }
    throw error
  }
}
