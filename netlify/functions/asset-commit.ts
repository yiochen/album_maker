import type { AssetCommitRequest } from '../../src/types/server'
import { isAssetId, startBackground, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'

/**
 * Checks that an original has arrived, and starts `asset-process-background`, which checks its
 * content and makes the smaller versions.
 */
export default withAssets(async ({ user, storage, request }, body) => {
  const { id, bytes, contentId = id } = body
  if (!isAssetId(id) || !isAssetId(contentId) || typeof bytes !== 'number') {
    return refuse(400, 'bad-request', 'Not an upload')
  }
  if (await storage.getSize(user.id, id, 'original') !== bytes) {
    return refuse(409, 'not-uploaded', 'The original has not arrived')
  }

  await startBackground(request, 'asset-process-background', { id, bytes, contentId } satisfies AssetCommitRequest)
  return json(202, {})
})
