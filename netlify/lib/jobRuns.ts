/**
 * Long jobs of background functions. One run at a time works on a job, and leaves the rest to the
 * next run when its time is up.
 */
import { randomUUID } from 'node:crypto'
import type { AssetContext } from './assets'

/** A run that has not been heard of for this long is dead. */
const STALLED_MS = 60_000

export type JobContext = Pick<AssetContext, 'admin' | 'user'>

/** Columns that all job tables have. */
export interface Job {
  id: string
  status: 'running' | 'done' | 'failed'
  run_id: string | null
  /** Including the current one. */
  runs: number
  updated_at: string
}

/** Whether nobody works on an unfinished job. */
export const isStalled = (job: Pick<Job, 'status' | 'run_id' | 'updated_at'>): boolean =>
  job.status === 'running' && (!job.run_id || Date.parse(job.updated_at) < Date.now() - STALLED_MS)

/** The right to work on a job, as long as `isLost` is false. */
export interface JobRun<T extends Job> {
  job: T
  /** As of the last sign of life. */
  isLost: () => boolean
  /** Asks the database. */
  checkIsLost: () => Promise<boolean>
  /** Ends the run. The job is over, or left to the next run. */
  end: (status: Job['status'], values?: object) => Promise<void>
  /** After an error: leaves the job alone until it counts as stalled, so that it is not tried again at once. */
  abandon: () => void
}

/** Null if the job is over or gone, or another run works on it. */
export async function claimJob<T extends Job>(
  { admin, user }: JobContext, table: 'import_jobs' | 'export_jobs', jobId: string,
): Promise<JobRun<T> | null> {
  const runId = randomUUID()
  const now = () => new Date().toISOString()
  const stalledBefore = new Date(Date.now() - STALLED_MS).toISOString()
  const { data } = await admin.from(table).update({ run_id: runId, updated_at: now() })
    .eq('owner_id', user.id).eq('id', jobId).eq('status', 'running')
    .or(`run_id.is.null,updated_at.lt."${stalledBefore}"`)
    .select().throwOnError()
  const claimed = data[0] as T | undefined
  if (!claimed) return null
  const job = { ...claimed, runs: claimed.runs + 1 }

  let isLost = false
  const update = async (values: object) => {
    const { data: rows, error } = await admin.from(table).update({ ...values, updated_at: now() })
      .eq('id', jobId).eq('run_id', runId).select('id')
    if (error) console.warn('The job was not updated:', error)
    else if (rows.length === 0) isLost = true
    return !error
  }
  await update({ runs: job.runs })
  const heartbeat = setInterval(() => void update({}), STALLED_MS / 4)
  return {
    job,
    isLost: () => isLost,
    checkIsLost: async () => {
      await update({})
      return isLost
    },
    abandon: () => clearInterval(heartbeat),
    end: async (status, values = {}) => {
      clearInterval(heartbeat)
      const last = { ...values, status, run_id: null }
      if (!await update(last)) await update(last)
    },
  }
}
