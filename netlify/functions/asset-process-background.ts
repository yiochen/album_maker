import { createHash } from 'node:crypto'
import { MAX_ASSET_BYTES } from '../../src/types/server'
import { isAssetId, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { makeDerivatives } from '../lib/derivatives'

/**
 * Makes the smaller versions of an uploaded original and marks the asset as ready. Netlify runs
 * functions with this name ending in the background: callers get an empty 202 at once.
 *
 * Doing it twice does no harm. If it fails, the asset stays pending and the app commits it again.
 */
export default withAssets(async ({ user, admin, storage }, { id, contentId = id }) => {
  if (!isAssetId(id) || !isAssetId(contentId)) return refuse(400, 'bad-request', 'Not an Asset ID')

  const existing = await admin.from('assets').select('status').eq('owner_id', user.id).eq('id', id).maybeSingle()
  if (existing.error) throw existing.error
  if (existing.data?.status !== 'pending') return json(200, {})

  const size = await storage.getSize(user.id, id, 'original')
  if (size === null || size > MAX_ASSET_BYTES) return refuse(409, 'not-uploaded', 'The original has not arrived')
  const original = await storage.read(user.id, id, 'original')
  if (`sha256-${createHash('sha256').update(original).digest('hex')}` !== contentId) {
    // Damaged on the way. Without it, the app uploads it again.
    await storage.remove(user.id, id, 'original')
    return refuse(409, 'not-uploaded', 'The original has other content than announced')
  }

  const { mimeType, width, height, full, preview, thumb } = await makeDerivatives(original)
  if (full) await storage.write(user.id, id, 'full', full.data, full.mimeType)
  await storage.write(user.id, id, 'preview', preview.data, preview.mimeType)
  await storage.write(user.id, id, 'thumb', thumb.data, thumb.mimeType)

  const { error } = await admin.from('assets')
    .update({ status: 'ready', mime_type: mimeType, width, height, bytes: original.length })
    .eq('owner_id', user.id).eq('id', id)
  if (error) throw error
  return json(200, {})
})
