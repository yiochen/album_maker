/** Encrypts Google tokens for the database, with a key that only the functions have. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const VERSION = 'v1'

function readKey(): Buffer | null {
  const key = Buffer.from(process.env.GOOGLE_TOKEN_KEY ?? '', 'base64')
  return key.length === 32 ? key : null
}

export const isTokenKeyValid = (): boolean => readKey() !== null

function requireKey(): Buffer {
  const key = readKey()
  if (!key) throw new Error('GOOGLE_TOKEN_KEY is not a base64 key of 32 bytes')
  return key
}

/** @param ownerId Bound to the result, so that a token copied to another user's row is useless. */
export function encryptToken(token: string, ownerId: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, requireKey(), iv).setAAD(Buffer.from(ownerId))
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return [VERSION, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url'))].join('.')
}

/** Throws if the text was changed, or encrypted with another key or for another owner. */
export function decryptToken(encrypted: string, ownerId: string): string {
  const [version, ...parts] = encrypted.split('.')
  if (version !== VERSION || parts.length !== 3) throw new Error('Not an encrypted token')
  const [iv, tag, data] = parts.map((part) => Buffer.from(part, 'base64url'))
  const decipher = createDecipheriv(ALGORITHM, requireKey(), iv, { authTagLength: 16 }).setAAD(Buffer.from(ownerId))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}
