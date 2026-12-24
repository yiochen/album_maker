import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { AllowedUser } from './auth'
import { refuse, withAllowedUser } from './auth'
import type { Derivatives } from './derivatives'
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

/** Starts a background function with the rights of the same user, so it needs no secret of its own. */
export async function startBackground(request: Request, name: `${string}-background`, body: object): Promise<void> {
  const started = await fetch(new URL(`/.netlify/functions/${name}`, request.url), {
    method: 'POST',
    headers: { Authorization: request.headers.get('Authorization') ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!started.ok) throw new Error(`The background function answered ${started.status}`)
}

/** Stores the smaller versions of an original. */
export async function storeDerivatives({ user, storage }: AssetContext, id: string, derivatives: Derivatives): Promise<void> {
  const { full, preview, thumb } = derivatives
  if (full) await storage.write(user.id, id, 'full', full.data, full.mimeType)
  await storage.write(user.id, id, 'preview', preview.data, preview.mimeType)
  await storage.write(user.id, id, 'thumb', thumb.data, thumb.mimeType)
}

/** Has all rights. Always filter by the owner. */
export const createAdminClient = (): SupabaseClient =>
  createClient(process.env.VITE_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

/** Wraps a function that takes JSON and works with an allow-listed user's photos. */
export const withAssets = (handle: (context: AssetContext, body: Record<string, unknown>) => Promise<Response>) =>
  withAllowedUser('POST', async (user, request) => {
    if (!areAssetsConfigured()) return refuse(503, 'not-configured', 'The image storage is not set up')
    const body: unknown = await request.json().catch(() => null)
    if (typeof body !== 'object' || body === null) return refuse(400, 'bad-request', 'Expected a JSON object')

    try {
      return await handle({ user, admin: createAdminClient(), storage: getStorage(), request }, body as Record<string, unknown>)
    } catch (error) {
      console.error('Asset request failed:', error)
      return refuse(503, 'unavailable', 'The image storage or the database is not available')
    }
  })
