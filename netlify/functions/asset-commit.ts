import type { AssetCommitRequest } from '../../src/types/server'
import { isAssetId, withAssets } from '../lib/assets'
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

  const started = await fetch(new URL('/.netlify/functions/asset-process-background', request.url), {
    method: 'POST',
    // It runs with the rights of the same user, so it needs no secret of its own.
    headers: { Authorization: request.headers.get('Authorization') ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, bytes, contentId } satisfies AssetCommitRequest),
  })
  if (!started.ok) throw new Error(`The background function answered ${started.status}`)
  return json(202, {})
})
