import type { AccountInfo } from '../../src/types/server'
import { areAssetsConfigured } from '../lib/assets'
import { json, withAllowedUser } from '../lib/auth'

/** Tells whether the signed-in account can use the server, and what is set up there. */
export default withAllowedUser('GET', async ({ email }) =>
  json(200, { email, isStorageConfigured: areAssetsConfigured() } satisfies AccountInfo),
)
