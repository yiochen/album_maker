/** Image storage: a private bucket on Cloudflare R2, or anything else that speaks the S3 protocol. */
import { AwsClient } from 'aws4fetch'

/** A video only has two: the full version is its `original`, and a small one its `preview`. */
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
  /** Stores a file of any size without having all of it in memory. */
  writeLarge: (ownerId: string, assetId: string, variant: AssetVariant, mimeType: string, chunks: AsyncIterable<Buffer>) => Promise<void>
  remove: (ownerId: string, assetId: string, variant: AssetVariant) => Promise<void>
  exports: ExportStorage
}

/** Files made for exports. They are kept apart from the photos, and only for some days. */
export interface ExportStorage {
  /** Browsers save the file as `filename`. */
  signDownload: (ownerId: string, name: string, seconds: number, filename: string) => Promise<string>
  read: (ownerId: string, name: string) => Promise<Buffer>
  write: (ownerId: string, name: string, body: Buffer) => Promise<void>
  /** Stores a file of any size without having all of it in memory. */
  writeLarge: (ownerId: string, name: string, mimeType: string, chunks: AsyncIterable<Buffer>) => Promise<void>
  remove: (ownerId: string, name: string) => Promise<void>
}

/** R2 wants all parts of an upload to have the same size, except for the last. S3 allows 10,000 parts. */
const PART_BYTES = 16 * 1024 * 1024

async function* toParts(chunks: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  let waiting: Buffer[] = []
  let bytes = 0
  for await (const chunk of chunks) {
    let rest = chunk
    while (bytes + rest.length >= PART_BYTES) {
      const end = PART_BYTES - bytes
      yield Buffer.concat([...waiting, rest.subarray(0, end)])
      rest = rest.subarray(end)
      waiting = []
      bytes = 0
    }
    if (rest.length > 0) waiting.push(rest)
    bytes += rest.length
  }
  if (bytes > 0) yield Buffer.concat(waiting)
}

export const findMissingVariables = (): string[] => VARIABLES.filter((name) => !process.env[name])

export function getStorage(): Storage {
  const [endpoint, bucket, accessKeyId, secretAccessKey] = VARIABLES.map((name) => process.env[name] ?? '')
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto', retries: 3 })

  const base = `${endpoint.replace(/\/$/, '')}/${bucket}/u`
  const urlOf = (ownerId: string, assetId: string, variant: AssetVariant) => new URL(`${base}/${ownerId}/${assetId}/${variant}`)
  const exportUrlOf = (ownerId: string, name: string) => new URL(`${base}/${ownerId}/exports/${name}`)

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

  const read = async (url: URL): Promise<Buffer> => {
    const response = await send(url, { method: 'GET' })
    if (!response.ok) throw new Error(`${url.pathname} is not in the storage`)
    return Buffer.from(await response.arrayBuffer())
  }

  const write = async (url: URL, body: Buffer | string, headers: Record<string, string> = {}, method = 'PUT'): Promise<Response> => {
    const response = await send(url, { method, body: typeof body === 'string' ? body : new Uint8Array(body), headers })
    if (!response.ok) throw new Error(`The bucket or upload does not exist: ${url.pathname}`)
    return response
  }

  const remove = async (url: URL): Promise<void> => {
    await send(url, { method: 'DELETE' })
  }

  const writeLarge = async (target: URL, chunks: AsyncIterable<Buffer>, headers: Record<string, string>): Promise<void> => {
    const withQuery = (query: Record<string, string>) => {
      const url = new URL(target)
      Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value))
      return url
    }
    const started = await write(withQuery({ uploads: '' }), '', headers, 'POST')
    const uploadId = /<UploadId>([^<]+)</.exec(await started.text())?.[1]
    if (!uploadId) throw new Error('The storage did not start the upload')
    try {
      const parts: string[] = []
      for await (const part of toParts(chunks)) {
        const partNumber = parts.length + 1
        const { headers } = await write(withQuery({ partNumber: String(partNumber), uploadId }), part)
        parts.push(`<Part><PartNumber>${partNumber}</PartNumber><ETag>${headers.get('ETag')}</ETag></Part>`)
      }
      const done = await write(withQuery({ uploadId }), `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`, { 'Content-Type': 'application/xml' }, 'POST')
      // This request can fail after it was answered with 200.
      const answer = await done.text()
      if (answer.includes('<Error>')) throw new Error(`The storage did not finish the upload: ${answer}`)
    } catch (error) {
      await remove(withQuery({ uploadId })).catch((failure) => console.warn('An upload was not cancelled:', failure))
      throw error
    }
  }

  return {
    signUpload: (ownerId, assetId) => sign(urlOf(ownerId, assetId, 'original'), 'PUT', UPLOAD_URL_SECONDS),
    signDownload: (ownerId, assetId, variant, seconds) => sign(urlOf(ownerId, assetId, variant), 'GET', seconds),
    getSize: async (...object) => {
      const response = await send(urlOf(...object), { method: 'HEAD' })
      return response.ok ? Number(response.headers.get('Content-Length')) : null
    },
    read: (...object) => read(urlOf(...object)),
    write: async (ownerId, assetId, variant, body, mimeType) => {
      await write(urlOf(ownerId, assetId, variant), body, { 'Content-Type': mimeType, 'Cache-Control': CACHE_CONTROL })
    },
    writeLarge: (ownerId, assetId, variant, mimeType, chunks) => (
      writeLarge(urlOf(ownerId, assetId, variant), chunks, { 'Content-Type': mimeType, 'Cache-Control': CACHE_CONTROL })
    ),
    remove: (...object) => remove(urlOf(...object)),
    exports: {
      signDownload: (ownerId, name, seconds, filename) => {
        const url = exportUrlOf(ownerId, name)
        const encoded = encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)
        url.searchParams.set('response-content-disposition', `attachment; filename*=UTF-8''${encoded}`)
        return sign(url, 'GET', seconds)
      },
      read: (ownerId, name) => read(exportUrlOf(ownerId, name)),
      write: async (ownerId, name, body) => {
        await write(exportUrlOf(ownerId, name), body)
      },
      writeLarge: (ownerId, name, mimeType, chunks) => writeLarge(exportUrlOf(ownerId, name), chunks, { 'Content-Type': mimeType }),
      remove: (ownerId, name) => remove(exportUrlOf(ownerId, name)),
    },
  }
}

const DERIVATIVES = ['full', 'preview', 'thumb'] as const

/** Deletes a photo in all sizes. Files that do not exist are fine. */
export async function removeAssetFiles(storage: Storage, ownerId: string, assetId: string): Promise<void> {
  await Promise.all((['original', ...DERIVATIVES] as const).map((variant) => storage.remove(ownerId, assetId, variant)))
}

/** Size of all smaller versions together. */
export async function measureDerivatives(storage: Storage, ownerId: string, assetId: string): Promise<number> {
  const sizes = await Promise.all(DERIVATIVES.map((variant) => storage.getSize(ownerId, assetId, variant)))
  return sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
}
