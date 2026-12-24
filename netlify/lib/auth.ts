import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ServerError } from '../../src/types/server'

export interface AllowedUser {
  id: string
  email: string
  /** Has the rights of the user, not of the server. */
  supabase: SupabaseClient
}

export const json = (status: number, body: object): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export const refuse = (status: number, code: ServerError['code'], error: string): Response =>
  json(status, { error, code } satisfies ServerError)

/**
 * Wraps a function that only allow-listed users may call. The token is checked with Supabase on
 * every request, so signing out and leaving the allow-list work at once.
 */
export const withAllowedUser =
  (method: string, handle: (user: AllowedUser, request: Request) => Promise<Response>) =>
  async (request: Request): Promise<Response> => {
    if (request.method !== method) return refuse(405, 'method-not-allowed', 'Method Not Allowed')

    const url = process.env.VITE_SUPABASE_URL
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY
    if (!url || !anonKey) return refuse(503, 'not-configured', 'The server is not set up')

    const [, token] = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '') ?? []
    if (!token) return refuse(401, 'not-signed-in', 'Not signed in')

    const supabase = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data, error } = await supabase.auth.getUser(token)
    if (error && (error.status === undefined || error.status === 0 || error.status >= 500)) {
      return refuse(503, 'unavailable', 'The sign-in service is not available')
    }
    if (error || !data.user) return refuse(401, 'not-signed-in', 'Not signed in')

    const allowed = await supabase.rpc('is_allowed')
    if (allowed.error) return refuse(503, 'unavailable', 'The database is not available')
    if (allowed.data !== true) return refuse(403, 'not-enabled', 'This account is not enabled')

    return handle({ id: data.user.id, email: data.user.email ?? '', supabase }, request)
  }
