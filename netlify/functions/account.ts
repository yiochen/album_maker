import type { AccountInfo } from '../../src/types/server'
import { json, withAllowedUser } from '../lib/auth'

const STORAGE_VARIABLES = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']

/** Tells whether the signed-in account can use the server, and what is set up there. */
export default withAllowedUser('GET', async ({ email }) =>
  json(200, {
    email,
    isStorageConfigured: STORAGE_VARIABLES.every((name) => Boolean(process.env[name])),
  } satisfies AccountInfo),
)
