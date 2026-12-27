/**
 * Videos from Google Photos. Their records are assets with an ID like `video-<hash>`, which the cleanup
 * treats like photos. `ready` means that the full version is there. The small one comes before that, and
 * `derivative_bytes` has its size from then on, or 0 if Google has none.
 */
import { MAX_VIDEO_BYTES, type VideoUrlsAnswer } from '../../src/types/server'
import { touchAsset, type AssetContext } from './assets'
import { getGoogleToken, listPickedPhotos, NotConnectedError, openVideo } from './google'
import { readImportedVideos } from './importJobs'
import type { JobContext } from './jobRuns'
import { removeAssetFiles } from './storage'

/** Netlify stops background functions after 15 minutes. No new copy is started after this time. */
const RUN_MS = 6 * 60_000
const PARALLEL_VIDEOS = 2
const MAX_ATTEMPTS = 2
/** While a video waits for its turn, its record is touched when each run starts. */
const GIVE_UP_MS = 30 * 60_000
const URL_SECONDS = 60 * 60

class TooLargeError extends Error {}

interface Still { assetId: string; mimeType: string; width: number; height: number }

/**
 * The still of a video that was imported before. Google may encode it anew each time, and it would then
 * look like another version of the photo.
 */
export async function findStill(context: JobContext, sourceImageId: string): Promise<Still | null> {
  const { data } = await context.admin.from('assets').select('id, mime_type, width, height')
    .eq('owner_id', context.user.id).eq('source_id', 'google-photos').eq('source_image_id', sourceImageId)
    .eq('status', 'ready').like('id', 'sha256-%').order('created_at').limit(1).throwOnError()
  if (data.length === 0) return null
  const [{ id, mime_type: mimeType, width, height }] = data
  await touchAsset(context, id)
  return { assetId: id, mimeType, width, height }
}

/** Makes the record of a video, unless there is one. */
export async function noteVideo(
  context: JobContext, id: string, { sourceImageId, width, height }: { sourceImageId: string; width: number; height: number },
): Promise<void> {
  await context.admin.from('assets').upsert({
    owner_id: context.user.id, id, mime_type: 'video/mp4', bytes: 0, width, height, source_id: 'google-photos', source_image_id: sourceImageId,
  }, { onConflict: 'owner_id,id', ignoreDuplicates: true }).throwOnError()
  await touchAsset(context, id)
}

interface WaitingVideo { id: string; googleId: string; hasSmall: boolean }

async function findWaiting({ admin, user }: JobContext, jobId: string): Promise<WaitingVideo[]> {
  const googleIds = new Map((await readImportedVideos({ admin, user }, jobId)).map(({ id, videoId }) => [videoId, id]))
  if (googleIds.size === 0) return []
  const { data } = await admin.from('assets').select('id, derivative_bytes')
    .eq('owner_id', user.id).eq('status', 'pending').like('id', 'video-%').throwOnError()
  return data.filter(({ id }) => googleIds.has(id))
    .map(({ id, derivative_bytes: bytes }) => ({ id, googleId: googleIds.get(id)!, hasSmall: bytes !== null }))
}

export const hasVideosToCopy = async (context: JobContext, jobId: string): Promise<boolean> => (await findWaiting(context, jobId)).length > 0

/** @returns Its size. */
async function copy(context: AssetContext, id: string, baseUrl: string, version: 'dv' | 'm18'): Promise<{ bytes: number; mimeType: string }> {
  const { admin, user, storage } = context
  const { mimeType, bytes: expected, body } = await openVideo(await getGoogleToken(admin, user.id), baseUrl, version)
  let bytes = 0
  const read = async function* () {
    for await (const chunk of body) {
      bytes += chunk.length
      // Thrown in here, it cancels the download and the upload.
      if (Math.max(bytes, expected) > MAX_VIDEO_BYTES) throw new TooLargeError('The video is too large')
      yield Buffer.from(chunk)
    }
  }
  await storage.writeLarge(user.id, id, version === 'dv' ? 'original' : 'preview', mimeType, read())
  return { bytes, mimeType }
}

async function copySmall(context: AssetContext, { id }: WaitingVideo, baseUrl: string): Promise<void> {
  const { bytes } = await copy(context, id, baseUrl, 'm18').catch((error) => {
    if (error instanceof NotConnectedError) throw error
    console.warn('There is no small version of a video:', error)
    return { bytes: 0 }
  })
  await context.admin.from('assets').update({ derivative_bytes: bytes })
    .eq('owner_id', context.user.id).eq('id', id).eq('status', 'pending').throwOnError()
}

/** Forgets a video that can't be copied. The app then says so, and picking it again tries again. */
async function giveUp({ admin, user, storage }: AssetContext, id: string): Promise<void> {
  await removeAssetFiles(storage, user.id, id)
  await admin.from('assets').delete().eq('owner_id', user.id).eq('id', id).eq('status', 'pending').throwOnError()
}

async function copyFull(context: AssetContext, { id }: WaitingVideo, baseUrl: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { bytes, mimeType } = await copy(context, id, baseUrl, 'dv')
      await context.admin.from('assets').update({ status: 'ready', bytes, mime_type: mimeType })
        .eq('owner_id', context.user.id).eq('id', id).eq('status', 'pending').throwOnError()
      return
    } catch (error) {
      if (error instanceof NotConnectedError) throw error
      console.error(`Copying a video failed (attempt ${attempt}):`, error)
      if (error instanceof TooLargeError || attempt >= MAX_ATTEMPTS) return giveUp(context, id)
    }
  }
}

/** Copies the videos of an import to the storage. @returns Whether all are done. */
export async function copyVideos(context: AssetContext, jobId: string, sessionId: string): Promise<boolean> {
  const deadline = Date.now() + RUN_MS
  const videos = await findWaiting(context, jobId)
  if (videos.length === 0) return true
  await Promise.all(videos.map(({ id }) => touchAsset(context, id)))
  // Asked for in each run, because the addresses only work for an hour.
  const picked = await listPickedPhotos(await getGoogleToken(context.admin, context.user.id), sessionId)
  const baseUrls = new Map(picked.map(({ id, baseUrl }) => [id, baseUrl]))

  const forEach = async (queue: WaitingVideo[], work: (video: WaitingVideo, baseUrl: string) => Promise<void>) => {
    const run = async () => {
      for (let video = queue.shift(); video; video = queue.shift()) {
        if (Date.now() >= deadline) return
        const baseUrl = baseUrls.get(video.googleId)
        if (baseUrl) await work(video, baseUrl)
        else await giveUp(context, video.id)
      }
    }
    const results = await Promise.allSettled(Array.from({ length: PARALLEL_VIDEOS }, run))
    const failure = results.find((result) => result.status === 'rejected')
    if (failure) throw failure.reason
  }
  // All small ones first: frames can be looked for with them.
  await forEach(videos.filter(({ hasSmall }) => !hasSmall), (video, baseUrl) => copySmall(context, video, baseUrl))
  await forEach([...videos], (video, baseUrl) => copyFull(context, video, baseUrl))
  return !await hasVideosToCopy(context, jobId)
}

export async function getVideoUrls({ admin, user, storage }: AssetContext, id: string): Promise<VideoUrlsAnswer> {
  const { data } = await admin.from('assets').select('status, derivative_bytes, last_used_at')
    .eq('owner_id', user.id).eq('id', id).maybeSingle().throwOnError()
  const isReady = data?.status === 'ready'
  const isCopying = data?.status === 'pending' && Date.parse(data.last_used_at) > Date.now() - GIVE_UP_MS
  if (!isReady && !isCopying) return { status: 'missing', smallUrl: null, fullUrl: null }
  return {
    status: isReady ? 'ready' : 'copying',
    smallUrl: data.derivative_bytes > 0 ? await storage.signDownload(user.id, id, 'preview', URL_SECONDS) : null,
    fullUrl: isReady ? await storage.signDownload(user.id, id, 'original', URL_SECONDS) : null,
  }
}
