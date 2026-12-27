import type { AssetUrlsAnswer, AssetUrlsRequest } from '../../src/types/server'
import { MAX_ASSET_URLS } from '../../src/types/server'
import { isAssetId, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { hasFullVersion } from '../lib/imageTypes'

const URL_SECONDS = 15 * 60
const SIZES = ['thumb', 'preview', 'full', 'original']

const isItem = (item: unknown): item is AssetUrlsRequest['items'][number] => {
  const { id, size } = (item ?? {}) as Record<string, unknown>
  return isAssetId(id) && SIZES.includes(size as string)
}

/** Gives out short-lived URLs for photos of the user. */
export default withAssets(async ({ user, storage }, { items }) => {
  if (!Array.isArray(items) || items.length > MAX_ASSET_URLS || !items.every(isItem)) {
    return refuse(400, 'bad-request', `Expected up to ${MAX_ASSET_URLS} items`)
  }

  const expiresAt = Date.now() + URL_SECONDS * 1000
  const { data, error } = await user.supabase.from('assets').select('id, mime_type')
    .eq('owner_id', user.id).eq('status', 'ready').in('id', [...new Set(items.map(({ id }) => id))])
  if (error) throw error
  const mimeTypes = new Map(data.map((row) => [row.id as string, row.mime_type as string]))

  const urls = await Promise.all(items.map(({ id, size }) => {
    const mimeType = mimeTypes.get(id)
    if (mimeType === undefined) return null
    const variant = size !== 'full' ? size : hasFullVersion(mimeType) ? 'full' : 'original'
    return storage.signDownload(user.id, id, variant, URL_SECONDS)
  }))
  return json(200, { urls, expiresAt } satisfies AssetUrlsAnswer)
})
