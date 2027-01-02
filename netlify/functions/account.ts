import type { AccountInfo } from '../../src/types/server'
import { areAssetsConfigured, createAdminClient } from '../lib/assets'
import { json, withAllowedUser } from '../lib/auth'
import { canExport } from '../lib/exports'
import { getGoogleAccess } from '../lib/google'

/** Tells whether the signed-in account can use the server, and what is set up there. */
export default withAllowedUser('GET', async ({ id, email }) => {
  const isStorageConfigured = areAssetsConfigured()
  const admin = isStorageConfigured ? createAdminClient() : null
  return json(200, {
    email,
    isStorageConfigured,
    ...(admin ? await getGoogleAccess(admin, id) : { googlePhotos: 'unavailable', googleAlbums: 'unavailable' }),
    canExport: admin !== null && await canExport(admin),
  } satisfies AccountInfo)
})
