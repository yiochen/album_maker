/** The work of `export-run-background`: draws the pages of an export, and puts them into a ZIP or PDF file or an album in Google Photos. */
import { APP_CONFIG } from '../../src/config'
import { parseDummyAssetId } from '../../src/utils/assets'
import { createPdf } from '../../src/utils/pdf'
import type { AssetContext } from './assets'
import { outputName, pageName, removePages, type ExportItem, type ExportJob } from './exports'
import { hasFullVersion } from './imageTypes'
import { claimJob, type JobRun } from './jobRuns'
import { exportSpread } from './spreadExport'
import { drawDummyPhoto } from './dummyPhoto'
import { addToGooglePhotos } from './googleExport'
import { createZip } from './zip'

/** Netlify stops background functions after 15 minutes. No new spread is started after this time. */
const RUN_MS = 9 * 60_000
const MAX_ATTEMPTS = 3
/** A job that crashes its function again and again must end at some point. */
const MAX_RUNS = 30

const createPhotoLoader = ({ admin, user, storage }: AssetContext) => async (assetId: string): Promise<Buffer> => {
  const dummy = parseDummyAssetId(assetId)
  if (dummy) return drawDummyPhoto(dummy)
  const { data } = await admin.from('assets').select('mime_type')
    .eq('owner_id', user.id).eq('id', assetId).eq('status', 'ready').maybeSingle().throwOnError()
  if (!data) throw new Error(`The photo ${assetId} is not on the server`)
  return storage.read(user.id, assetId, hasFullVersion(data.mime_type) ? 'full' : 'original')
}

/** Draws one spread, and stores its files. */
async function processSpread(context: AssetContext, { job, checkIsLost }: JobRun<ExportJob>, items: ExportItem[]): Promise<void> {
  const { admin, user, storage } = context
  const positions = items.map(({ position }) => position)
  const update = (values: object, only = positions) => (
    admin.from('export_items').update(values).eq('job_id', job.id).in('position', only).throwOnError()
  )
  const attempts = Math.max(...items.map((item) => item.attempts)) + 1
  // A crash does not get to the end of this function.
  if (attempts > MAX_ATTEMPTS) {
    await update({ status: 'failed' })
    return
  }
  await update({ attempts })
  try {
    const spread = job.spreads.find(({ id }) => id === items[0].spread_id)
    if (!spread) throw new Error(`The spread ${items[0].spread_id} is missing`)
    const files = await exportSpread(spread, job.settings, items.map(({ side }) => side), {
      format: job.format === 'png' ? 'png' : 'jpeg', quality: job.quality,
      // One second apart, so that the pages stay in order wherever photos are sorted by time.
      ...(job.is_for_google && { takenAt: positions.map((position) => new Date(Date.parse(job.created_at) + position * 1000)) }),
    }, createPhotoLoader(context))
    for (const [index, file] of files.entries()) {
      if (await checkIsLost()) return
      await storage.exports.write(user.id, pageName(job.id, positions[index]), file)
      await update({ status: 'done', bytes: file.length }, [positions[index]])
    }
  } catch (error) {
    console.error(`Exporting a spread failed (attempt ${attempts}):`, error)
    if (attempts >= MAX_ATTEMPTS) await admin.from('export_items').update({ status: 'failed' }).eq('job_id', job.id).in('position', positions).eq('status', 'pending').throwOnError()
  }
}

async function readItems({ admin }: AssetContext, jobId: string): Promise<ExportItem[]> {
  const { data } = await admin.from('export_items').select('position, spread_id, side, filename, status, attempts, google_item_id')
    .eq('job_id', jobId).order('position').throwOnError()
  return data as ExportItem[]
}

/** Puts the finished pages into one ZIP or PDF file. Returns its size. */
async function storeOutput({ user, storage }: AssetContext, { job, isLost }: JobRun<ExportJob>, items: ExportItem[]): Promise<number> {
  let bytes = 0
  async function* readFiles() {
    for (const { position, filename } of items) {
      if (isLost()) throw new Error('Another run has taken over')
      yield { filename, data: await storage.exports.read(user.id, pageName(job.id, position)) }
    }
  }
  async function* readPages() {
    for await (const { data } of readFiles()) yield new Uint8Array(data)
  }
  async function* count(chunks: AsyncIterable<Uint8Array>) {
    for await (const chunk of chunks) {
      bytes += chunk.length
      yield Buffer.from(chunk.buffer, chunk.byteOffset, chunk.length)
    }
  }
  const isPdf = job.format === 'pdf'
  const chunks = isPdf ? createPdf(readPages(), { title: job.name, ppi: APP_CONFIG.PPI }) : createZip(readFiles())
  await storage.exports.writeLarge(user.id, outputName(job), isPdf ? 'application/pdf' : 'application/zip', count(chunks))
  return bytes
}

/** The user may delete an export while it is being made. Files that were written after that have no owner. */
async function removeIfDeleted({ admin, user, storage }: AssetContext, job: ExportJob, positions: number[]): Promise<void> {
  const { data } = await admin.from('export_jobs').select('id').eq('id', job.id).throwOnError()
  if (data.length > 0) return
  await removePages(storage, user.id, job.id, positions)
  await storage.exports.remove(user.id, outputName(job))
}

/** Works on an export until it is done or time is up. Does nothing if another run is on it. */
export async function runExport(context: AssetContext, jobId: string): Promise<'over' | 'unfinished'> {
  const run = await claimJob<ExportJob>(context, 'export_jobs', jobId)
  if (!run) return 'over'
  const { job, isLost, checkIsLost, end, abandon } = run
  let positions: number[] = []
  const deadline = Date.now() + (Number(process.env.TEST_EXPORT_RUN_MS) || RUN_MS)
  try {
    if (job.runs > MAX_RUNS) {
      await end('failed')
      return 'over'
    }
    for (;;) {
      const items = await readItems(context, job.id)
      positions = items.length > 0 ? items.map(({ position }) => position) : positions
      if (await checkIsLost()) return 'over'
      const pending = items.filter(({ status }) => status === 'pending')
      if (pending.length === 0) {
        const done = items.filter(({ status }) => status === 'done')
        if (job.is_for_google) {
          const result = await addToGooglePhotos(context, run, done, deadline)
          if (result === 'lost') return 'over'
          if (result === 'unfinished') {
            await end('running')
            return 'unfinished'
          }
          await end(result.addedCount > 0 && !result.problem ? 'done' : 'failed', { problem: result.problem })
          await removePages(context.storage, context.user.id, job.id, positions)
            .catch((error) => console.warn('Files of an export were not deleted:', error))
          return 'over'
        }
        const bytes = done.length > 0 ? await storeOutput(context, run, done) : null
        await end(bytes === null ? 'failed' : 'done', { bytes })
        // They are deleted with the export at the latest.
        await removePages(context.storage, context.user.id, job.id, positions)
          .catch((error) => console.warn('Files of an export were not deleted:', error))
        return 'over'
      }
      // Those that failed before come last.
      const [next] = pending.sort((a, b) => a.attempts - b.attempts || a.position - b.position)
      await processSpread(context, run, pending.filter(({ spread_id: spreadId }) => spreadId === next.spread_id))
      // At least one spread, so that every run gets on.
      if (Date.now() >= deadline) {
        await end('running')
        return 'unfinished'
      }
    }
  } finally {
    // After an error, the next call of `export-list` starts it again.
    abandon()
    if (isLost()) await removeIfDeleted(context, job, positions)
  }
}
