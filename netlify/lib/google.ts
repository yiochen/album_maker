/** Calls to Google: OAuth tokens, which are kept encrypted in the database, and the Photos Picker API. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { VideoRef } from '../../src/types'
import type { GooglePhotosAccess, PickerSession } from '../../src/types/server'
import { toVideoId } from './videoId'
import { decryptToken, encryptToken, isTokenKeyValid } from './tokenCrypto'

const PICK_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'
const ADD_SCOPE = 'https://www.googleapis.com/auth/photoslibrary.appendonly'
/** A token has to last for a while after it was handed out. */
const EXPIRY_MARGIN_MS = 5 * 60_000
const MAX_RETRY_DELAY_MS = 60_000
/** Keeps the lists that the app reads while importing short. */
const MAX_PICKED_PHOTOS = 300

/** A server on this machine that stands in for Google. Only the tests set it. */
const testUrl = () => process.env.TEST_GOOGLE_URL
const oauthUrl = (path: string) => `${testUrl() ?? 'https://oauth2.googleapis.com'}/${path}`
const libraryUrl = (path: string) => `${testUrl() ?? 'https://photoslibrary.googleapis.com'}/v1/${path}`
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
  if (!answer.scope) return
  const { error: scopeError } = await admin.from('google_connections').update({ scopes: answer.scope }).eq('owner_id', ownerId)
  // The migration may be missing. Importing works without it.
  if (scopeError) console.warn('What the user has allowed was not noted:', scopeError)
}

/** @param redirectUri For a sign-in window, Google expects the origin of the page that opened it. */
export async function connectGoogle(admin: SupabaseClient, ownerId: string, code: string, redirectUri: string, purpose: 'import' | 'export'): Promise<void> {
  const answer = await requestToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
  // For an export, the app tells the user what is missing.
  if (purpose === 'import' && !answer.scope?.split(' ').includes(PICK_SCOPE)) throw new GoogleRefusedError('Access to Google Photos was not given', 403)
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

export type GoogleAccess = Record<'googlePhotos' | 'googleAlbums', GooglePhotosAccess>

/** What the user has allowed. Null if the database can't say, because the migration is missing. */
async function readScopes(admin: SupabaseClient, ownerId: string): Promise<string[] | null> {
  const { data, error } = await admin.from('google_connections').select('scopes').eq('owner_id', ownerId).maybeSingle()
  if (error) {
    console.error('Exports can not go to Google Photos:', error)
    return null
  }
  // Older connections are for picking photos.
  return (data?.scopes ?? PICK_SCOPE).split(' ')
}

export async function getGoogleAccess(admin: SupabaseClient, ownerId: string): Promise<GoogleAccess> {
  if (!isGoogleConfigured()) {
    const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'].filter((name) => !process.env[name])
    if (!isTokenKeyValid()) missing.push('GOOGLE_TOKEN_KEY (32 bytes in base64)')
    console.warn(`Google Photos are imported on the device, because these variables are not set correctly: ${missing.join(', ')}`)
    return { googlePhotos: 'unavailable', googleAlbums: 'unavailable' }
  }
  try {
    const connection = await readConnection(admin, ownerId)
    const isUsable = connection && (connection.refresh_token || Date.parse(connection.expires_at) > Date.now() + EXPIRY_MARGIN_MS)
    const scopes = await readScopes(admin, ownerId)
    const check = (scope: string) => (isUsable && (scopes ?? [PICK_SCOPE]).includes(scope) ? 'connected' : 'disconnected')
    return { googlePhotos: check(PICK_SCOPE), googleAlbums: scopes ? check(ADD_SCOPE) : 'unavailable' }
  } catch (error) {
    // The migration may be missing. Photos are then imported on the device.
    console.error('The Google connection could not be read:', error)
    return { googlePhotos: 'unavailable', googleAlbums: 'unavailable' }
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
  /** If it is a video. */
  video?: VideoRef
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
  mediaFile?: { baseUrl?: string; filename?: string; mimeType?: string; mediaFileMetadata?: { width?: number; height?: number; videoMetadata?: { fps?: number } } }
}

/** The photos and videos that were picked in a session. */
export async function listPickedPhotos(token: string, sessionId: string): Promise<PickedPhoto[]> {
  const photos: PickedPhoto[] = []
  let pageToken: string | undefined
  do {
    const query = new URLSearchParams({ sessionId, pageSize: '100', ...(pageToken && { pageToken }) })
    const page = await callPicker<{ mediaItems?: PickedMediaItem[]; nextPageToken?: string }>(token, `mediaItems?${query}`, {}, 4)
    for (const { id, createTime, mediaFile } of page.mediaItems ?? []) {
      if (!id || !mediaFile?.baseUrl || !mediaFile.mimeType) continue
      const isVideo = mediaFile.mimeType.startsWith('video/')
      if (!isVideo && !mediaFile.mimeType.startsWith('image/')) continue
      const { width, height, videoMetadata } = mediaFile.mediaFileMetadata ?? {}
      const isTimeValid = createTime !== undefined && !Number.isNaN(Date.parse(createTime))
      photos.push({
        id,
        filename: mediaFile.filename ?? 'Photo',
        mimeType: mediaFile.mimeType,
        baseUrl: mediaFile.baseUrl,
        takenAt: isTimeValid ? createTime : null,
        width,
        height,
        ...(isVideo && { video: { id: toVideoId(id), ...(videoMetadata?.fps && { fps: videoMetadata.fps }) } }),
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

/** Google makes pictures as large as they are asked for, but not larger than the video. */
const MAX_STILL_DIMENSION = 4096

/** The original of a photo, or Google's still of a video. */
export async function downloadPhoto(
  token: string, { baseUrl, video, width = MAX_STILL_DIMENSION, height = MAX_STILL_DIMENSION }: PickedPhoto, maxBytes: number,
): Promise<Buffer> {
  // `=d` is the original file, and `no` leaves out the play button.
  const url = video ? `${baseUrl}=w${width}-h${height}-no` : `${baseUrl}=d`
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

/**
 * Opens a video for reading. `dv` is the full version. Google does not document `m18`, a small version
 * with 360 lines, so there may be none.
 */
export async function openVideo(token: string, baseUrl: string, version: 'dv' | 'm18'): Promise<{ mimeType: string; bytes: number; body: AsyncIterable<Uint8Array> }> {
  const url = `${baseUrl}=${version}`
  if (!isGoogleAddress(url)) throw new GoogleRefusedError('The video is not at Google', 400)
  const response = await fetchFromGoogle(url, { headers: { Authorization: `Bearer ${token}` } }, 4)
  const mimeType = response.headers.get('Content-Type') ?? ''
  if (!response.ok || !response.body || !mimeType.startsWith('video/')) {
    await response.body?.cancel()
    throw new GoogleRefusedError(`Google answered ${response.status} with ${mimeType || 'nothing'} instead of a video`, response.status)
  }
  return { mimeType, bytes: Number(response.headers.get('Content-Length')), body: response.body as unknown as AsyncIterable<Uint8Array> }
}

// ─── Photos Library API ──────────────────────────────────────────────

/** Google takes longer titles, but not by much. */
const MAX_TITLE_LENGTH = 500
/** About half a minute, which Google asks for when there were too many requests. */
const LIBRARY_RETRIES = 5

interface GoogleStatus {
  code?: number
  message?: string
}

const isStorageFull = ({ code, message }: GoogleStatus) => code === 8 || /storage/i.test(message ?? '')

async function callLibrary(token: string, path: string, body: string | Buffer, headers: Record<string, string>): Promise<Response> {
  const response = await fetchFromGoogle(libraryUrl(path), {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, ...headers }, body: body as BodyInit,
  }, LIBRARY_RETRIES)
  if (response.ok) return response
  if (response.status === 401) throw new NotConnectedError('Google does not accept the token')
  const text = await response.text()
  throw new GoogleRefusedError(`Google Photos answered ${response.status}: ${text.slice(0, 500)}`, response.status)
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

export async function createGoogleAlbum(token: string, title: string): Promise<{ id: string; url: string }> {
  const response = await callLibrary(token, 'albums', JSON.stringify({ album: { title: title.slice(0, MAX_TITLE_LENGTH) } }), JSON_HEADERS)
  const { id, productUrl } = await response.json() as { id: string; productUrl: string }
  return { id, url: productUrl }
}

/** Sends a file, which is kept in its full quality. It shows up once it was added to an album. */
export async function uploadToGoogle(token: string, file: Buffer, mimeType: string): Promise<string> {
  const response = await callLibrary(token, 'uploads', file, {
    'Content-Type': 'application/octet-stream', 'X-Goog-Upload-Content-Type': mimeType, 'X-Goog-Upload-Protocol': 'raw',
  })
  return response.text()
}

/** Adds uploaded files to the end of an album. The IDs are in the same order, and null for those that Google refused. */
export async function addToGoogleAlbum(token: string, albumId: string, files: { uploadToken: string; fileName: string }[]): Promise<{ ids: (string | null)[]; isStorageFull: boolean }> {
  const response = await callLibrary(token, 'mediaItems:batchCreate', JSON.stringify({
    albumId, newMediaItems: files.map((simpleMediaItem) => ({ simpleMediaItem })),
  }), JSON_HEADERS)
  const { newMediaItemResults: results = [] } = await response.json() as {
    newMediaItemResults?: { uploadToken: string; status?: GoogleStatus; mediaItem?: { id: string } }[]
  }
  const ids = files.map(({ uploadToken, fileName }) => {
    const result = results.find((item) => item.uploadToken === uploadToken)
    if (result?.mediaItem) return result.mediaItem.id
    console.error(`Google Photos did not take ${fileName}:`, result?.status)
    return null
  })
  return { ids, isStorageFull: results.some(({ status }) => status && isStorageFull(status)) }
}
