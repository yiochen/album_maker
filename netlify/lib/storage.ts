/** Image storage: a private bucket on Cloudflare R2, or anything else that speaks the S3 protocol. */
import { AwsClient } from 'aws4fetch'

export type AssetVariant =
  /** The file as the user picked it. */
  | 'original'
  /** JPEG version of an original that browsers can't show. Only exists for those. */
  | 'full'
  | 'preview'
  | 'thumb'

const VARIABLES = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const

/** Uploads on a slow connection have to finish within this time. */
const UPLOAD_URL_SECONDS = 60 * 60

/** An object from this storage never changes, so browsers may keep it. */
const CACHE_CONTROL = 'private, max-age=31536000, immutable'

export interface Storage {
  /** URL that lets a browser store the original without any other rights. */
  signUpload: (ownerId: string, assetId: string) => Promise<string>
  signDownload: (ownerId: string, assetId: string, variant: AssetVariant, seconds: number) => Promise<string>
  /** Size in bytes, or null if there is no such object. */
  getSize: (ownerId: string, assetId: string, variant: AssetVariant) => Promise<number | null>
  read: (ownerId: string, assetId: string, variant: AssetVariant) => Promise<Buffer>
  write: (ownerId: string, assetId: string, variant: AssetVariant, body: Buffer, mimeType: string) => Promise<void>
  remove: (ownerId: string, assetId: string, variant: AssetVariant) => Promise<void>
}

export const isStorageConfigured = (): boolean => VARIABLES.every((name) => Boolean(process.env[name]))

export function getStorage(): Storage {
  const [endpoint, bucket, accessKeyId, secretAccessKey] = VARIABLES.map((name) => process.env[name] ?? '')
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto', retries: 3 })

  const urlOf = (ownerId: string, assetId: string, variant: AssetVariant) =>
    new URL(`${endpoint.replace(/\/$/, '')}/${bucket}/u/${ownerId}/${assetId}/${variant}`)

  const sign = async (url: URL, method: string, seconds: number): Promise<string> => {
    url.searchParams.set('X-Amz-Expires', String(seconds))
    return (await client.sign(url.href, { method, aws: { signQuery: true } })).url
  }

  const send = async (url: URL, init: RequestInit): Promise<Response> => {
    const response = await client.fetch(url.href, init)
    if (!response.ok && response.status !== 404) {
      throw new Error(`Storage answered ${response.status} to ${init.method} ${url.pathname}`)
    }
    return response
  }

  return {
    signUpload: (ownerId, assetId) => sign(urlOf(ownerId, assetId, 'original'), 'PUT', UPLOAD_URL_SECONDS),
    signDownload: (ownerId, assetId, variant, seconds) => sign(urlOf(ownerId, assetId, variant), 'GET', seconds),
    getSize: async (...object) => {
      const response = await send(urlOf(...object), { method: 'HEAD' })
      return response.ok ? Number(response.headers.get('Content-Length')) : null
    },
    read: async (...object) => {
      const response = await send(urlOf(...object), { method: 'GET' })
      if (!response.ok) throw new Error(`${object.join('/')} is not in the storage`)
      return Buffer.from(await response.arrayBuffer())
    },
    write: async (ownerId, assetId, variant, body, mimeType) => {
      const response = await send(urlOf(ownerId, assetId, variant), {
        method: 'PUT',
        body: new Uint8Array(body),
        headers: { 'Content-Type': mimeType, 'Cache-Control': CACHE_CONTROL },
      })
      if (!response.ok) throw new Error('The bucket does not exist')
    },
    remove: async (...object) => {
      await send(urlOf(...object), { method: 'DELETE' })
    },
  }
}
