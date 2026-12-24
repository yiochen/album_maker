/** Import jobs in the database. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GoogleImportAnswer } from '../../src/types/server'
import type { PickedPhoto } from './google'
import type { Job, JobContext } from './jobRuns'

/** Finished jobs are of no use once the app has read them. */
const KEEP_JOBS_MS = 7 * 24 * 60 * 60_000

export interface ImportJob extends Job {
  session_id: string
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

/** Deletes old jobs of one user or of all. */
export async function removeExpiredImports(admin: SupabaseClient, now: Date, ownerId: string | null): Promise<void> {
  const query = admin.from('import_jobs').delete().lt('created_at', new Date(now.getTime() - KEEP_JOBS_MS).toISOString())
  await (ownerId ? query.eq('owner_id', ownerId) : query).throwOnError()
}

export async function createJob(context: JobContext, sessionId: string): Promise<ImportJob> {
  const { admin, user } = context
  await removeExpiredImports(admin, new Date(), user.id)
  // Another tab may have been faster.
  await admin.from('import_jobs')
    .upsert({ owner_id: user.id, session_id: sessionId }, { onConflict: 'owner_id,session_id', ignoreDuplicates: true })
    .throwOnError()
  return (await findJob(context, sessionId))!
}

export async function readProgress({ admin }: JobContext, job: ImportJob): Promise<GoogleImportAnswer> {
  const { data } = await admin.from('import_items')
    .select('id, filename, taken_at, status, asset_id, mime_type, width, height')
    .eq('job_id', job.id).order('position').throwOnError()
  return {
    status: job.status === 'running' ? 'running' : 'done',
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
