/** Deletes for good what nobody needs any more: albums, photos, exports and import jobs. */
import { TRASH_DAYS } from '../../src/types/server'
import type { AssetContext } from './assets'
import { countExpiredExports, removeExpiredExports } from './exports'
import { removeExpiredImports } from './importJobs'
import { measureDerivatives, removeAssetFiles } from './storage'

const DAY_MS = 24 * 60 * 60_000
/** Photos stay this long after their upload, or after the last album stopped using them. */
const GRACE_DAYS = 7

const ASSETS_AT_ONCE = 10
const MEASURED_PER_RUN = 100
/** Netlify stops scheduled functions after 30 seconds. The next run does the rest. */
const RUN_MS = 20_000

export interface CleanupOptions {
  now: Date
  /** Only finds out what would be deleted. */
  isDryRun?: boolean
  /** Only this account. */
  ownerId?: string
}

export interface CleanupReport {
  albums: number
  assets: number
  /** Size of the deleted photos. */
  bytes: number
  exports: number
}

type Context = Pick<AssetContext, 'admin' | 'storage'>
interface UnusedAsset { owner_id: string; id: string; total_bytes: number }

const sumBytes = (assets: UnusedAsset[]) => assets.reduce((sum, asset) => sum + asset.total_bytes, 0)

async function findUnneeded({ admin }: Context, now: Date, ownerId: string | null, expiredBefore: string, unusedBefore: string): Promise<CleanupReport> {
  const { data: albums } = await admin.rpc('find_expired_albums', { p_before: expiredBefore, p_owner: ownerId }).throwOnError()
  const { data: assets } = await admin.rpc('find_unused_assets', { p_before: unusedBefore, p_owner: ownerId }).throwOnError()
  for (const { owner_id: owner, id } of albums) console.log(`Would delete album ${id} of ${owner}`)
  for (const { owner_id: owner, id } of assets) console.log(`Would delete photo ${id} of ${owner}`)
  return { albums: albums.length, assets: assets.length, bytes: sumBytes(assets), exports: await countExpiredExports(admin, now, ownerId) }
}

/** Deletes files before the record: if that fails, the record is still there for the next run. */
async function removeUnusedAssets({ admin, storage }: Context, unusedBefore: string, ownerId: string | null, deadline: number): Promise<UnusedAsset[]> {
  const removed: UnusedAsset[] = []
  while (Date.now() < deadline) {
    const { data } = await admin.rpc('claim_unused_assets', {
      p_before: unusedBefore, p_owner: ownerId, p_limit: ASSETS_AT_ONCE,
    }).throwOnError()
    const results = await Promise.allSettled((data as UnusedAsset[]).map(async (asset) => {
      await removeAssetFiles(storage, asset.owner_id, asset.id)
      await admin.from('assets').delete()
        .eq('owner_id', asset.owner_id).eq('id', asset.id).eq('status', 'deleting').throwOnError()
      console.log(`Deleted photo ${asset.id} of ${asset.owner_id}`)
      return asset
    }))
    for (const result of results) {
      if (result.status === 'fulfilled') removed.push(result.value)
      else console.error('A photo was not deleted:', result.reason)
    }
    // The same ones would come again.
    if (results.length < ASSETS_AT_ONCE || results.some(({ status }) => status === 'rejected')) break
  }
  return removed
}

/** For photos from before their smaller versions were measured, or when noting the size failed. */
async function measureAssets({ admin, storage }: Context, ownerId: string | null, deadline: number): Promise<void> {
  const query = admin.from('assets').select('owner_id, id').eq('status', 'ready').is('derivative_bytes', null).limit(MEASURED_PER_RUN)
  const { data } = await (ownerId ? query.eq('owner_id', ownerId) : query).throwOnError()
  for (const { owner_id: owner, id } of data) {
    if (Date.now() >= deadline) return
    await admin.from('assets').update({ derivative_bytes: await measureDerivatives(storage, owner, id) })
      .eq('owner_id', owner).eq('id', id).throwOnError()
  }
}

export async function runCleanup(context: Context, { now, isDryRun = false, ownerId }: CleanupOptions): Promise<CleanupReport> {
  const { admin } = context
  const owner = ownerId ?? null
  const deadline = Date.now() + RUN_MS
  const expiredBefore = new Date(now.getTime() - TRASH_DAYS * DAY_MS).toISOString()
  const unusedBefore = new Date(now.getTime() - GRACE_DAYS * DAY_MS).toISOString()
  if (isDryRun) return findUnneeded(context, now, owner, expiredBefore, unusedBefore)

  const { data: albums } = await admin.rpc('purge_expired_albums', { p_before: expiredBefore, p_owner: owner }).throwOnError()
  const exports = await removeExpiredExports(context, now, owner)
  // Before the photos: the app could still add those of an import to an album.
  await removeExpiredImports(admin, now, owner)
  const assets = await removeUnusedAssets(context, unusedBefore, owner, deadline)
  await measureAssets(context, owner, deadline)
  return { albums, assets: assets.length, bytes: sumBytes(assets), exports }
}
