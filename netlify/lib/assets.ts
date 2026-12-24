import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { AllowedUser } from './auth'
import { refuse, withAllowedUser } from './auth'
import { getStorage, findMissingVariables, type Storage } from './storage'

const ASSET_ID = /^sha256-[0-9a-f]{64}$/

export const isAssetId = (value: unknown): value is string => typeof value === 'string' && ASSET_ID.test(value)

/** Whether photos can be stored. Functions need the secret key because users can't write asset records. */
export function areAssetsConfigured(): boolean {
  const missing = findMissingVariables()
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY')
  if (missing.length > 0) console.warn(`Photos are not stored, because these variables are not set: ${missing.join(', ')}`)
  return missing.length === 0
}

export interface AssetContext {
  user: AllowedUser
  /** Has all rights. Always filter by the owner. */
  admin: SupabaseClient
  storage: Storage
  request: Request
}

/** Wraps a function that takes JSON and works with an allow-listed user's photos. */
export const withAssets = (handle: (context: AssetContext, body: Record<string, unknown>) => Promise<Response>) =>
  withAllowedUser('POST', async (user, request) => {
    if (!areAssetsConfigured()) return refuse(503, 'not-configured', 'The image storage is not set up')
    const body: unknown = await request.json().catch(() => null)
    if (typeof body !== 'object' || body === null) return refuse(400, 'bad-request', 'Expected a JSON object')

    const admin = createClient(process.env.VITE_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    try {
      return await handle({ user, admin, storage: getStorage(), request }, body as Record<string, unknown>)
    } catch (error) {
      console.error('Asset request failed:', error)
      return refuse(503, 'unavailable', 'The image storage or the database is not available')
    }
  })
