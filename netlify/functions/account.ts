import type { AccountInfo } from '../../src/types/server'
import { areAssetsConfigured, createAdminClient } from '../lib/assets'
import { json, withAllowedUser } from '../lib/auth'
import { getGoogleAccess } from '../lib/google'

/** Tells whether the signed-in account can use the server, and what is set up there. */
export default withAllowedUser('GET', async ({ id, email }) => {
  const isStorageConfigured = areAssetsConfigured()
  return json(200, {
    email,
    isStorageConfigured,
    googlePhotos: isStorageConfigured ? await getGoogleAccess(createAdminClient(), id) : 'unavailable',
  } satisfies AccountInfo)
})
