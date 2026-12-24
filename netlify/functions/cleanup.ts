import { areAssetsConfigured, createAdminClient } from '../lib/assets'
import { runCleanup } from '../lib/cleanup'
import { getStorage } from '../lib/storage'

/**
 * Deletes what is no longer needed. Netlify calls it, and only for the production deploy.
 * With `CLEANUP_DRY_RUN=1` it only logs what it would delete.
 */
export default async function cleanup(): Promise<Response> {
  if (!process.env.VITE_SUPABASE_URL || !areAssetsConfigured()) return new Response(null, { status: 204 })
  const isDryRun = process.env.CLEANUP_DRY_RUN === '1'
  const report = await runCleanup({ admin: createAdminClient(), storage: getStorage() }, { now: new Date(), isDryRun })
  console.log(isDryRun ? 'Dry run, nothing was deleted. Found:' : 'Deleted:', JSON.stringify(report))
  return new Response(null, { status: 204 })
}

export const config = { schedule: '@daily' }
