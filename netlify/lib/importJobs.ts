/** Import jobs in the database. A job is worked on by one run of the background function at a time. */
import { randomUUID } from 'node:crypto'
import type { GoogleImportAnswer } from '../../src/types/server'
import type { AssetContext } from './assets'
import type { PickedPhoto } from './google'

/** A run that has not been heard of for this long is dead. */
const STALLED_MS = 60_000
/** Finished jobs are of no use once the app has read them. */
const KEEP_JOBS_MS = 7 * 24 * 60 * 60_000

type JobContext = Pick<AssetContext, 'admin' | 'user'>

export interface ImportJob {
  id: string
  session_id: string
  status: 'running' | 'done'
  run_id: string | null
  updated_at: string
}

export interface ImportItem {
  id: string
  filename: string
  status: 'pending' | 'done' | 'failed'
  attempts: number
}

const JOB_COLUMNS = 'id, session_id, status, run_id, updated_at'

export async function findJob({ admin, user }: JobContext, sessionId: string): Promise<ImportJob | null> {
  const { data, error } = await admin.from('import_jobs').select(JOB_COLUMNS)
    .eq('owner_id', user.id).eq('session_id', sessionId).maybeSingle()
  if (error) throw error
  return data as ImportJob | null
}

export async function createJob(context: JobContext, sessionId: string): Promise<ImportJob> {
  const { admin, user } = context
  await admin.from('import_jobs').delete().eq('owner_id', user.id)
    .lt('created_at', new Date(Date.now() - KEEP_JOBS_MS).toISOString()).throwOnError()
  // Another tab may have been faster.
  await admin.from('import_jobs')
    .upsert({ owner_id: user.id, session_id: sessionId }, { onConflict: 'owner_id,session_id', ignoreDuplicates: true })
    .throwOnError()
  return (await findJob(context, sessionId))!
}

/** Whether nobody works on an unfinished job. */
export const isStalled = (job: ImportJob): boolean =>
  job.status === 'running' && (!job.run_id || Date.parse(job.updated_at) < Date.now() - STALLED_MS)

export async function readProgress({ admin }: JobContext, job: ImportJob): Promise<GoogleImportAnswer> {
  const { data } = await admin.from('import_items')
    .select('id, filename, taken_at, status, asset_id, mime_type, width, height')
    .eq('job_id', job.id).order('position').throwOnError()
  return {
    status: job.status,
    totalCount: data.length,
    photos: data.filter(({ status }) => status === 'done').map((item) => ({
      sourceImageId: item.id,
      assetId: item.asset_id,
      filename: item.filename,
      mimeType: item.mime_type,
      width: item.width,
      height: item.height,
      ...(item.taken_at && { createdAt: Date.parse(item.taken_at) }),
    })),
    failedFilenames: data.filter(({ status }) => status === 'failed').map(({ filename }) => filename),
  }
}

/** The right to work on a job, as long as `isLost` is false. */
export interface JobRun {
  job: ImportJob
  isLost: () => boolean
  /** Ends the run. The job is over, or left to the next run. */
  end: (status: 'running' | 'done') => Promise<void>
  /** After an error: leaves the job alone until it counts as stalled, so that it is not tried again at once. */
  abandon: () => void
}

/** Null if the job is done, or another run works on it. */
export async function claimJob({ admin, user }: JobContext, jobId: string): Promise<JobRun | null> {
  const runId = randomUUID()
  const now = () => new Date().toISOString()
  const stalledBefore = new Date(Date.now() - STALLED_MS).toISOString()
  const { data } = await admin.from('import_jobs').update({ run_id: runId, updated_at: now() })
    .eq('owner_id', user.id).eq('id', jobId).eq('status', 'running')
    .or(`run_id.is.null,updated_at.lt."${stalledBefore}"`)
    .select(`${JOB_COLUMNS}, runs`).throwOnError()
  const job = data[0] as (ImportJob & { runs: number }) | undefined
  if (!job) return null

  let isLost = false
  const update = async (values: object) => {
    const { data: rows, error } = await admin.from('import_jobs').update({ ...values, updated_at: now() })
      .eq('id', jobId).eq('run_id', runId).select('id')
    if (error) console.warn('The import job was not updated:', error)
    else if (rows.length === 0) isLost = true
    return !error
  }
  await update({ runs: job.runs + 1 })
  const heartbeat = setInterval(() => void update({}), STALLED_MS / 4)
  return {
    job,
    isLost: () => isLost,
    abandon: () => clearInterval(heartbeat),
    end: async (status) => {
      clearInterval(heartbeat)
      if (!await update({ status, run_id: null })) await update({ status, run_id: null })
    },
  }
}

export async function addItems({ admin }: JobContext, jobId: string, photos: PickedPhoto[]): Promise<void> {
  if (photos.length === 0) return
  await admin.from('import_items').upsert(
    photos.map(({ id, filename, takenAt }, position) => ({ job_id: jobId, id, position, filename, taken_at: takenAt })),
    { onConflict: 'job_id,id', ignoreDuplicates: true },
  ).throwOnError()
}

export async function readPendingItems({ admin }: JobContext, jobId: string): Promise<ImportItem[]> {
  const { data } = await admin.from('import_items').select('id, filename, status, attempts')
    .eq('job_id', jobId).eq('status', 'pending').order('attempts').order('position').throwOnError()
  return data as ImportItem[]
}

export async function updateItem({ admin }: JobContext, jobId: string, itemId: string, values: object): Promise<void> {
  await admin.from('import_items').update(values).eq('job_id', jobId).eq('id', itemId).throwOnError()
}

/** Gives up everything that is left. */
export async function failPendingItems({ admin }: JobContext, jobId: string): Promise<void> {
  await admin.from('import_items').update({ status: 'failed' }).eq('job_id', jobId).eq('status', 'pending').throwOnError()
}
