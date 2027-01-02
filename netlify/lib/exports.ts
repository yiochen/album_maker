/** Exports in the database and in the storage. The drawing is in `exportRun.ts`, because it needs a large library. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AlbumSettings, Spread } from '../../src/types'
import type { ExportFormat, GoogleExportProblem, ServerExport } from '../../src/types/server'
import type { AssetContext } from './assets'
import type { Job } from './jobRuns'
import type { Storage } from './storage'

const URL_SECONDS = 60 * 60

export interface ExportJob extends Job {
  owner_id: string
  settings: AlbumSettings
  spreads: Spread[]
  name: string
  format: ExportFormat
  quality: number
  bytes: number | null
  created_at: string
  expires_at: string
  /** It goes to an album in Google Photos instead of a file. */
  is_for_google: boolean
  google_album_id: string | null
  google_album_url: string | null
  problem: GoogleExportProblem | null
}

export type PageSide = 'left' | 'right'

export interface ExportItem {
  position: number
  spread_id: string
  side: PageSide | null
  filename: string
  status: 'pending' | 'done' | 'failed'
  attempts: number
  google_item_id: string | null
}

export const getExtension = (format: ExportFormat) => (format === 'pdf' ? 'pdf' : 'zip')
/** The finished file. */
export const outputName = ({ id, format }: Pick<ExportJob, 'id' | 'format'>) => `${id}.${getExtension(format)}`
export const pageName = (jobId: string, position: number) => `${jobId}/${position}`

export async function canExport(admin: SupabaseClient): Promise<boolean> {
  // The migration may be missing. Albums are then exported on the device.
  const { error } = await admin.from('export_jobs').select('id, is_for_google').limit(1)
  if (error) console.error('Albums are exported on the device, because the tables for exports can not be read:', error)
  return !error
}

const LIST_COLUMNS = 'id, name, format, status, run_id, runs, updated_at, bytes, created_at, expires_at, is_for_google, google_album_url, problem, export_items(position, filename, status, google_item_id)'

export type ListedJob = Pick<ExportJob, 'id' | 'name' | 'format' | 'status' | 'run_id' | 'runs' | 'updated_at' | 'bytes' | 'created_at' | 'expires_at' | 'is_for_google' | 'google_album_url' | 'problem'>
  & { export_items: Pick<ExportItem, 'position' | 'filename' | 'status' | 'google_item_id'>[] }

/** Exports of an album that have not expired, newest first. */
export async function listExports({ admin, user }: AssetContext, albumId: string): Promise<ListedJob[]> {
  const { data } = await admin.from('export_jobs').select(LIST_COLUMNS)
    .eq('owner_id', user.id).eq('album_id', albumId).gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false }).throwOnError()
  return data as ListedJob[]
}

export async function describeExport({ user, storage }: AssetContext, job: ListedJob): Promise<ServerExport> {
  const items = [...job.export_items].sort((a, b) => a.position - b.position)
  return {
    id: job.id,
    name: job.name,
    format: job.format,
    status: job.status,
    doneCount: items.filter(({ status }) => status !== 'pending').length,
    totalCount: items.length,
    failedFilenames: items.filter(({ status }) => status === 'failed').map(({ filename }) => filename),
    createdAt: Date.parse(job.created_at),
    ...(job.is_for_google && {
      google: {
        albumUrl: job.google_album_url,
        addedCount: items.filter(({ google_item_id: googleId }) => googleId).length,
        problem: job.problem,
      },
    }),
    ...(job.status === 'done' && !job.is_for_google && {
      download: {
        url: await storage.exports.signDownload(user.id, outputName(job), URL_SECONDS, `${job.name}.${getExtension(job.format)}`),
        bytes: job.bytes ?? 0,
        expiresAt: Date.parse(job.expires_at),
      },
    }),
  }
}

// ─── Deleting ────────────────────────────────────────────────────────

export async function removePages(storage: Storage, ownerId: string, jobId: string, positions: number[]): Promise<void> {
  for (let start = 0; start < positions.length; start += 10) {
    await Promise.all(positions.slice(start, start + 10).map((position) => storage.exports.remove(ownerId, pageName(jobId, position))))
  }
}

/** Deletes files first: if that fails, the job is still there for the next attempt. */
async function removeExport({ admin, storage }: Pick<AssetContext, 'admin' | 'storage'>, ownerId: string, job: Pick<ExportJob, 'id' | 'format'>): Promise<void> {
  // Ends a run before its files are deleted, so that it does not write new ones.
  const { data: stopped } = await admin.from('export_jobs').update({ status: 'failed', run_id: null })
    .eq('id', job.id).eq('status', 'running').select('id').throwOnError()
  const { data } = await admin.from('export_items').select('position').eq('job_id', job.id).throwOnError()
  const removeFiles = async () => {
    await removePages(storage, ownerId, job.id, data.map(({ position }) => position))
    await storage.exports.remove(ownerId, outputName(job))
  }
  await removeFiles()
  await admin.from('export_jobs').delete().eq('id', job.id).throwOnError()
  // The run may have been writing a file just then. It only cleans up after itself once the job is gone.
  if (stopped.length > 0) await removeFiles()
}

export async function deleteExport(context: AssetContext, jobId: string): Promise<void> {
  const { data } = await context.admin.from('export_jobs').select('id, format')
    .eq('owner_id', context.user.id).eq('id', jobId).throwOnError()
  if (data.length > 0) await removeExport(context, context.user.id, data[0])
}

async function findExpired(admin: SupabaseClient, now: Date, ownerId: string | null): Promise<Pick<ExportJob, 'id' | 'owner_id' | 'format'>[]> {
  const query = admin.from('export_jobs').select('id, owner_id, format').lte('expires_at', now.toISOString())
  return (await (ownerId ? query.eq('owner_id', ownerId) : query).throwOnError()).data
}

export const countExpiredExports = async (admin: SupabaseClient, now: Date, ownerId: string | null): Promise<number> =>
  (await findExpired(admin, now, ownerId)).length

/** Deletes exports whose time is over, of one user or of all. Returns how many. */
export async function removeExpiredExports(context: Pick<AssetContext, 'admin' | 'storage'>, now: Date, ownerId: string | null): Promise<number> {
  const expired = await findExpired(context.admin, now, ownerId)
  for (const job of expired) await removeExport(context, job.owner_id, job)
  return expired.length
}
