/** Calls to Google: OAuth tokens, which are kept encrypted in the database, and the Photos Picker API. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GooglePhotosAccess, PickerSession } from '../../src/types/server'
import type { TestVideo, VideoVersion } from '../../src/types/videoTest'
import { decryptToken, encryptToken, isTokenKeyValid } from './tokenCrypto'

const SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'
/** A token has to last for a while after it was handed out. */
const EXPIRY_MARGIN_MS = 5 * 60_000
const MAX_RETRY_DELAY_MS = 60_000
/** Keeps the lists that the app reads while importing short. */
const MAX_PICKED_PHOTOS = 300

/** A server on this machine that stands in for Google. Only the tests set it. */
const testUrl = () => process.env.TEST_GOOGLE_URL
const oauthUrl = (path: string) => `${testUrl() ?? 'https://oauth2.googleapis.com'}/${path}`
const pickerUrl = (path: string) => `${testUrl() ?? 'https://photospicker.googleapis.com'}/v1/${path}`

/** There is no access to the user's Google account, or not any more. */
export class NotConnectedError extends Error {}

/** Google refused, and would do so again. */
export class GoogleRefusedError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export const isGoogleConfigured = (): boolean =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) && isTokenKeyValid()

/** Tries again while Google is busy, and waits longer each time. */
async function fetchFromGoogle(url: string, init: RequestInit = {}, retries = 1): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let failure: string
    let delayMs = 1000 * 2 ** attempt
    try {
      const response = await fetch(url, init)
      if (response.status !== 429 && response.status < 500) return response
      failure = `Google answered ${response.status}`
      delayMs = Math.max(delayMs, Number(response.headers.get('Retry-After')) * 1000 || 0)
    } catch (error) {
      failure = `Google can't be reached: ${error}`
    }
    if (attempt >= retries) throw new Error(failure)
    await new Promise((resolve) => setTimeout(resolve, Math.min(delayMs, MAX_RETRY_DELAY_MS)))
  }
}

// ─── Tokens ──────────────────────────────────────────────────────────

interface TokenAnswer {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  error?: string
}

async function requestToken(grant: Record<string, string>): Promise<TokenAnswer> {
  const response = await fetchFromGoogle(oauthUrl('token'), {
    method: 'POST',
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      ...grant,
    }),
  })
  const answer = await response.json() as TokenAnswer
  if (response.ok && answer.access_token) return answer
  throw new GoogleRefusedError(`Google gave no token: ${answer.error ?? response.status}`, response.status)
}

async function saveTokens(admin: SupabaseClient, ownerId: string, answer: TokenAnswer): Promise<void> {
  const { error } = await admin.from('google_connections').upsert({
    owner_id: ownerId,
    access_token: encryptToken(answer.access_token!, ownerId),
    expires_at: new Date(Date.now() + (answer.expires_in ?? 3600) * 1000).toISOString(),
    // Left out, an earlier one is kept.
    ...(answer.refresh_token && { refresh_token: encryptToken(answer.refresh_token, ownerId) }),
    updated_at: new Date().toISOString(),
  })
  if (error) throw error
}

/** @param redirectUri For a sign-in window, Google expects the origin of the page that opened it. */
export async function connectGoogle(admin: SupabaseClient, ownerId: string, code: string, redirectUri: string): Promise<void> {
  const answer = await requestToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
  if (!answer.scope?.split(' ').includes(SCOPE)) throw new GoogleRefusedError('Access to Google Photos was not given', 403)
  await saveTokens(admin, ownerId, answer)
}

async function readConnection(admin: SupabaseClient, ownerId: string) {
  const { data, error } = await admin.from('google_connections')
    .select('access_token, refresh_token, expires_at').eq('owner_id', ownerId).maybeSingle()
  if (error) throw error
  return data as { access_token: string; refresh_token: string | null; expires_at: string } | null
}

export async function forgetGoogle(admin: SupabaseClient, ownerId: string): Promise<void> {
  const { error } = await admin.from('google_connections').delete().eq('owner_id', ownerId)
  if (error) throw error
}

export async function getGoogleAccess(admin: SupabaseClient, ownerId: string): Promise<GooglePhotosAccess> {
  if (!isGoogleConfigured()) {
    const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'].filter((name) => !process.env[name])
    if (!isTokenKeyValid()) missing.push('GOOGLE_TOKEN_KEY (32 bytes in base64)')
    console.warn(`Google Photos are imported on the device, because these variables are not set correctly: ${missing.join(', ')}`)
    return 'unavailable'
  }
  try {
    const connection = await readConnection(admin, ownerId)
    const isUsable = connection && (connection.refresh_token || Date.parse(connection.expires_at) > Date.now() + EXPIRY_MARGIN_MS)
    return isUsable ? 'connected' : 'disconnected'
  } catch (error) {
    // The migration may be missing. Photos are then imported on the device.
    console.error('The Google connection could not be read:', error)
    return 'unavailable'
  }
}

/** Null if it was encrypted with a key that is no longer in use. */
function tryDecrypt(encrypted: string | null, ownerId: string): string | null {
  if (!encrypted) return null
  try {
    return decryptToken(encrypted, ownerId)
  } catch (error) {
    console.warn('A stored Google token can no longer be read:', error)
    return null
  }
}

/** Throws a `NotConnectedError` if the user has to sign in to Google again. */
export async function getGoogleToken(admin: SupabaseClient, ownerId: string): Promise<string> {
  const connection = await readConnection(admin, ownerId)
  if (!connection) throw new NotConnectedError('Not connected to Google')
  if (Date.parse(connection.expires_at) > Date.now() + EXPIRY_MARGIN_MS) {
    const token = tryDecrypt(connection.access_token, ownerId)
    if (token) return token
  }
  const refreshToken = tryDecrypt(connection.refresh_token, ownerId)
  if (!refreshToken) throw new NotConnectedError('The access to Google has run out')
  try {
    const answer = await requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken })
    await saveTokens(admin, ownerId, answer)
    return answer.access_token!
  } catch (error) {
    // Google answers 400 if the user has taken the access away.
    if (error instanceof GoogleRefusedError && error.status === 400) throw new NotConnectedError(error.message)
    throw error
  }
}

/** Forgets the access in any case. Returns whether Google was told, too. */
export async function disconnectGoogle(admin: SupabaseClient, ownerId: string): Promise<boolean> {
  const connection = await readConnection(admin, ownerId)
  if (!connection) return true
  let isRevoked = false
  try {
    const token = tryDecrypt(connection.refresh_token, ownerId) ?? decryptToken(connection.access_token, ownerId)
    const response = await fetchFromGoogle(oauthUrl('revoke'), { method: 'POST', body: new URLSearchParams({ token }) })
    // 400: it was no longer valid.
    isRevoked = response.ok || response.status === 400
  } catch (error) {
    console.error('Google was not told about disconnecting:', error)
  }
  await forgetGoogle(admin, ownerId)
  return isRevoked
}

// ─── Photos Picker API ───────────────────────────────────────────────

export interface PickedPhoto {
  id: string
  filename: string
  mimeType: string
  baseUrl: string
  takenAt: string | null
  width?: number
  height?: number
}

async function callPicker<T>(token: string, path: string, init: RequestInit = {}, retries?: number): Promise<T> {
  const response = await fetchFromGoogle(pickerUrl(path), {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  }, retries)
  if (response.status === 401) throw new NotConnectedError('Google does not accept the token')
  if (!response.ok) throw new GoogleRefusedError(`The picker answered ${response.status}`, response.status)
  return await response.json() as T
}

export const createPickerSession = (token: string): Promise<PickerSession> =>
  callPicker(token, 'sessions', { method: 'POST', body: JSON.stringify({ pickingConfig: { maxItemCount: String(MAX_PICKED_PHOTOS) } }) })

export const readPickerSession = (token: string, sessionId: string): Promise<PickerSession> =>
  callPicker(token, `sessions/${encodeURIComponent(sessionId)}`)

export async function deletePickerSession(token: string, sessionId: string): Promise<void> {
  await callPicker(token, `sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
}

interface PickedMediaItem {
  id?: string
  createTime?: string
  mediaFile?: { baseUrl?: string; filename?: string; mimeType?: string; mediaFileMetadata?: { width?: number; height?: number } }
}

/** The photos that were picked in a session. Leaves out videos. */
export async function listPickedPhotos(token: string, sessionId: string): Promise<PickedPhoto[]> {
  const photos: PickedPhoto[] = []
  let pageToken: string | undefined
  do {
    const query = new URLSearchParams({ sessionId, pageSize: '100', ...(pageToken && { pageToken }) })
    const page = await callPicker<{ mediaItems?: PickedMediaItem[]; nextPageToken?: string }>(token, `mediaItems?${query}`, {}, 4)
    for (const { id, createTime, mediaFile } of page.mediaItems ?? []) {
      if (!id || !mediaFile?.baseUrl || !mediaFile.mimeType?.startsWith('image/')) continue
      const isTimeValid = createTime !== undefined && !Number.isNaN(Date.parse(createTime))
      photos.push({
        id,
        filename: mediaFile.filename ?? 'Photo',
        mimeType: mediaFile.mimeType,
        baseUrl: mediaFile.baseUrl,
        takenAt: isTimeValid ? createTime : null,
        width: mediaFile.mediaFileMetadata?.width,
        height: mediaFile.mediaFileMetadata?.height,
      })
    }
    pageToken = page.nextPageToken
  } while (pageToken)
  return photos
}

/** The token goes along with the request, so it must not go anywhere else. */
export function isGoogleAddress(address: string): boolean {
  const allowed = testUrl()
  if (allowed && address.startsWith(`${allowed}/`)) return true
  const { protocol, hostname } = new URL(address)
  return protocol === 'https:' && hostname.endsWith('.googleusercontent.com')
}

export async function downloadPhoto(token: string, baseUrl: string, maxBytes: number): Promise<Buffer> {
  // `=d` is the original file.
  const url = `${baseUrl}=d`
  if (!isGoogleAddress(url)) throw new GoogleRefusedError('The photo is not at Google', 400)
  const response = await fetchFromGoogle(url, { headers: { Authorization: `Bearer ${token}` } }, 4)
  if (!response.ok) throw new GoogleRefusedError(`Google answered ${response.status} to the download`, response.status)
  if (Number(response.headers.get('Content-Length')) > maxBytes) {
    await response.body?.cancel()
    throw new GoogleRefusedError('The photo is too large', 413)
  }
  const original = Buffer.from(await response.arrayBuffer())
  if (original.length > maxBytes) throw new GoogleRefusedError('The photo is too large', 413)
  return original
}

// ─── Only for the video test on a deploy preview ─────────────────────

export async function listPickedVideos(token: string, sessionId: string): Promise<TestVideo[]> {
  interface Item {
    id?: string
    mediaFile?: {
      baseUrl?: string; filename?: string; mimeType?: string
      mediaFileMetadata?: { width?: number; height?: number; videoMetadata?: { fps?: number; processingStatus?: string } }
    }
  }
  const videos: TestVideo[] = []
  let pageToken: string | undefined
  do {
    const query = new URLSearchParams({ sessionId, pageSize: '100', ...(pageToken && { pageToken }) })
    const page = await callPicker<{ mediaItems?: Item[]; nextPageToken?: string }>(token, `mediaItems?${query}`, {}, 4)
    for (const { id, mediaFile } of page.mediaItems ?? []) {
      if (!id || !mediaFile?.baseUrl || !mediaFile.mimeType?.startsWith('video/') || !isGoogleAddress(mediaFile.baseUrl)) continue
      const { width, height, videoMetadata } = mediaFile.mediaFileMetadata ?? {}
      videos.push({
        id, filename: mediaFile.filename ?? 'Video', mimeType: mediaFile.mimeType, baseUrl: mediaFile.baseUrl,
        width, height, fps: videoMetadata?.fps, processingStatus: videoMetadata?.processingStatus,
      })
    }
    pageToken = page.nextPageToken
  } while (pageToken)
  return videos
}

export async function openVideo(token: string, baseUrl: string, version: VideoVersion): Promise<Response & { body: ReadableStream<Uint8Array> }> {
  const url = `${baseUrl}=${version}`
  if (!URL.canParse(url) || !isGoogleAddress(url)) throw new GoogleRefusedError('The video is not at Google', 400)
  const response = await fetchFromGoogle(url, { headers: { Authorization: `Bearer ${token}` } }, 4)
  if (!response.ok || !response.body) throw new GoogleRefusedError(`Google answered ${response.status} to the video download`, response.status)
  const type = response.headers.get('Content-Type') ?? ''
  if (!type.startsWith('video/')) {
    await response.body.cancel()
    throw new GoogleRefusedError(`Google sent ${type || 'something unknown'} instead of a video`, 415)
  }
  return response as Response & { body: ReadableStream<Uint8Array> }
}
