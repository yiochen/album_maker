import type { AssetUploadAnswer } from '../../src/types/server'
import { MAX_ASSET_BYTES } from '../../src/types/server'
import { isAssetId, touchAsset, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'

const isCount = (value: unknown, max: number): value is number =>
  Number.isInteger(value) && (value as number) > 0 && (value as number) <= max
const isText = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maxLength

/** Tells whether an original has to be uploaded, and where to. */
export default withAssets(async (context, body) => {
  const { user, admin, storage } = context
  const { id, mimeType, bytes, width, height, sourceId, sourceImageId } = body
  if (!isAssetId(id) || !isCount(bytes, MAX_ASSET_BYTES) || !isText(mimeType, 100) || !mimeType.startsWith('image/')) {
    return refuse(400, 'bad-request', 'Not a photo that can be stored')
  }

  const answer = (content: AssetUploadAnswer) => json(200, content)
  const existing = await admin.from('assets').select('status').eq('owner_id', user.id).eq('id', id).maybeSingle()
  if (existing.error) throw existing.error
  // The app tries again later. By then the files are gone, and it can upload them anew.
  if (existing.data?.status === 'deleting') return refuse(503, 'unavailable', 'The photo is being deleted')
  if (existing.data) await touchAsset(context, id)
  if (existing.data?.status === 'ready') return answer({ status: 'ready' })

  // Leaves an existing record alone: by now, another device may have finished it.
  const { error } = await admin.from('assets').upsert({
    owner_id: user.id,
    id,
    mime_type: mimeType,
    bytes,
    width: isCount(width, 1_000_000) ? width : null,
    height: isCount(height, 1_000_000) ? height : null,
    source_id: isText(sourceId, 200) ? sourceId : null,
    source_image_id: isText(sourceImageId, 2000) ? sourceImageId : null,
  }, { onConflict: 'owner_id,id', ignoreDuplicates: true })
  if (error) throw error

  if (await storage.getSize(user.id, id, 'original') === bytes) return answer({ status: 'uploaded' })
  return answer({ status: 'needed', url: await storage.signUpload(user.id, id) })
})
