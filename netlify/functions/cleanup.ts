import { areAssetsConfigured, createAdminClient } from '../lib/assets'
import { removeExpiredExports } from '../lib/exports'
import { getStorage } from '../lib/storage'

/** Deletes what is no longer needed. Netlify calls it, and only for the production deploy. */
export default async function cleanup(): Promise<Response> {
  if (!process.env.VITE_SUPABASE_URL || !areAssetsConfigured()) return new Response(null, { status: 204 })
  const count = await removeExpiredExports({ admin: createAdminClient(), storage: getStorage() }, new Date())
  console.log(`Deleted ${count} expired exports`)
  return new Response(null, { status: 204 })
}

export const config = { schedule: '@daily' }
