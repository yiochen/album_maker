/** Import jobs in the database. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GoogleImportAnswer, GoogleImportedPhoto, PickerSession } from '../../src/types/server'
import { parseDurationMs } from '../../src/utils/duration'
import type { VideoRef } from '../../src/types'
import type { PickedPhoto } from './google'
import type { Job, JobContext } from './jobRuns'

/** Finished jobs are of no use once the app has read them. */
const KEEP_JOBS_MS = 7 * 24 * 60 * 60_000

export interface ImportJob extends Job {
  session_id: string
  album_id: string | null
  /** Null while the picker is open. */
  picked_at: string | null
  picking_ends_at: string
  is_in_album: boolean
}

export interface ImportItem {
  id: string
  filename: string
  status: 'pending' | 'done' | 'failed'
  attempts: number
  video: VideoRef | null
}

const JOB_COLUMNS = 'id, session_id, album_id, status, run_id, updated_at, picked_at, picking_ends_at, is_in_album'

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

/** How long a function waits for the user to pick. While the app is open, it starts another one after that. */
const MAX_PICKING_MS = 10 * 60_000

export async function createJob(context: JobContext, session: PickerSession & { id: string }, albumId: string | null): Promise<ImportJob> {
  const pickingMs = Math.min(parseDurationMs(session.pollingConfig?.timeoutIn) || MAX_PICKING_MS, MAX_PICKING_MS)
  const { admin, user } = context
  await removeExpiredImports(admin, new Date(), user.id)
  // Another tab may have been faster.
  await admin.from('import_jobs')
    .upsert({
      owner_id: user.id, session_id: session.id, album_id: albumId,
      picked_at: session.mediaItemsSet ? new Date().toISOString() : null,
      picking_ends_at: new Date(Date.now() + pickingMs).toISOString(),
    }, { onConflict: 'owner_id,session_id', ignoreDuplicates: true })
    .throwOnError()
  return (await findJob(context, session.id))!
}

export async function notePicked({ admin }: JobContext, jobId: string): Promise<void> {
  await admin.from('import_jobs').update({ picked_at: new Date().toISOString() }).eq('id', jobId).throwOnError()
}

export async function noteInAlbum({ admin }: JobContext, jobId: string): Promise<void> {
  await admin.from('import_jobs').update({ is_in_album: true }).eq('id', jobId).throwOnError()
}

export async function deleteJob({ admin }: JobContext, jobId: string): Promise<void> {
  await admin.from('import_jobs').delete().eq('id', jobId).throwOnError()
}

export async function readProgress({ admin }: JobContext, job: ImportJob): Promise<GoogleImportAnswer> {
  if (job.status === 'running' && !job.picked_at) return { status: 'picking' }
  const { data } = await admin.from('import_items')
    .select('id, filename, taken_at, status, asset_id, mime_type, width, height, video')
    .eq('job_id', job.id).order('position').throwOnError()
  return {
    status: job.status === 'running' ? 'running' : 'done',
    isInAlbum: job.is_in_album,
    totalCount: data.length,
    photos: data.filter(({ status }) => status === 'done').map((item) => ({
      sourceImageId: item.id,
      assetId: item.asset_id,
      filename: item.filename,
      mimeType: item.mime_type,
      width: item.width,
      height: item.height,
      ...(item.taken_at && { createdAt: Date.parse(item.taken_at) }),
      ...(item.video && { video: item.video }),
    })),
    failedFilenames: data.filter(({ status }) => status === 'failed').map(({ filename }) => filename),
  }
}

/** The photos that the server has stored. */
export async function readImportedPhotos(context: JobContext, job: ImportJob): Promise<GoogleImportedPhoto[]> {
  const progress = await readProgress(context, { ...job, status: 'done' })
  return 'photos' in progress ? progress.photos : []
}

export async function addItems({ admin }: JobContext, jobId: string, photos: PickedPhoto[]): Promise<void> {
  if (photos.length === 0) return
  await admin.from('import_items').upsert(
    photos.map(({ id, filename, takenAt, video }, position) => ({ job_id: jobId, id, position, filename, taken_at: takenAt, video: video ?? null })),
    { onConflict: 'job_id,id', ignoreDuplicates: true },
  ).throwOnError()
}

export async function readPendingItems({ admin }: JobContext, jobId: string): Promise<ImportItem[]> {
  const { data } = await admin.from('import_items').select('id, filename, status, attempts, video')
    .eq('job_id', jobId).eq('status', 'pending').order('attempts').order('position').throwOnError()
  return data as ImportItem[]
}

export async function updateItem({ admin }: JobContext, jobId: string, itemId: string, values: object): Promise<void> {
  await admin.from('import_items').update(values).eq('job_id', jobId).eq('id', itemId).throwOnError()
}

/** The videos of an import whose stills are stored, by their ID at Google. */
export async function readImportedVideos({ admin }: JobContext, jobId: string): Promise<{ id: string; videoId: string }[]> {
  const { data } = await admin.from('import_items').select('id, video')
    .eq('job_id', jobId).eq('status', 'done').not('video', 'is', null).order('position').throwOnError()
  return (data as { id: string; video: VideoRef }[]).map(({ id, video }) => ({ id, videoId: video.id }))
}

/** Gives up everything that is left. */
export async function failPendingItems({ admin }: JobContext, jobId: string): Promise<void> {
  await admin.from('import_items').update({ status: 'failed' }).eq('job_id', jobId).eq('status', 'pending').throwOnError()
}
