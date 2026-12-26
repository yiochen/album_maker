import type { SharedAlbum } from '../../src/types/server'
import { areAssetsConfigured, createAdminClient } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { isShareCode, toSharedSpreads } from '../lib/shares'
import { getStorage } from '../lib/storage'

const URL_SECONDS = 15 * 60

/**
 * The album behind a share link, for anybody who has the link. Needs no account, so everything it
 * answers is public to those people: only what is on the pages, and only the 1024 px photos.
 */
export default async (request: Request): Promise<Response> => {
  if (request.method !== 'POST') return refuse(405, 'method-not-allowed', 'Method Not Allowed')
  if (!process.env.VITE_SUPABASE_URL || !areAssetsConfigured()) {
    return refuse(503, 'not-configured', 'Sharing is not set up')
  }
  const body = await request.json().catch(() => null) as { code?: unknown } | null
  const code = body?.code
  if (!isShareCode(code)) return refuse(404, 'not-found', 'There is no such link')

  try {
    const { data, error } = await createAdminClient().rpc('get_shared_album', { p_code: code })
    if (error) throw error
    const [album] = data as { owner_id: string; rev: number; data: Record<string, unknown>; photos: string[] }[]
    if (!album) return refuse(404, 'not-found', 'There is no such link')

    const storage = getStorage()
    const expiresAt = Date.now() + URL_SECONDS * 1000
    const photoUrls = Object.fromEntries(await Promise.all(album.photos.map(async (id) => (
      [id, await storage.signDownload(album.owner_id, id, 'preview', URL_SECONDS)] as const
    ))))
    const settings = album.data.settings as SharedAlbum['settings']
    return json(200, {
      name: album.data.name as string, rev: album.rev, settings,
      spreads: toSharedSpreads(album.data.spreads as SharedAlbum['spreads'], settings), photoUrls, expiresAt,
    } satisfies SharedAlbum)
  } catch (error) {
    // Without the code, which must not get into the log.
    console.error('Reading a shared album failed:', error)
    return refuse(503, 'unavailable', 'The image storage or the database is not available')
  }
}
