/** Puts imported photos into the album on the server, so that no device has to be there for it. */
import type { Album } from '../../src/types'
import type { AlbumImport, GoogleImportedPhoto } from '../../src/types/server'
import { addImportedPhotos, photoKey, toPoolImage } from '../../src/utils/importedPhotos'
import type { JobContext } from './jobRuns'

/** A device may save the album at the same time. */
const MAX_ATTEMPTS = 10

/** @returns False if the server does not have the album (yet), or if it is in the trash. */
export async function addPhotosToAlbum({ admin, user }: JobContext, albumId: string, photos: GoogleImportedPhoto[]): Promise<boolean> {
  const images = photos.map(toPoolImage)
  const keys = new Set(images.map(photoKey))
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data } = await admin.from('albums').select('rev, save_id, data, imported')
      .eq('owner_id', user.id).eq('id', albumId).is('deleted_at', null).maybeSingle().throwOnError()
    if (!data) return false
    const row = data as { rev: number; save_id: string | null; data: Album; imported: AlbumImport | null }
    const album = addImportedPhotos(row.data, images)
    if (!album) return true

    const last = row.imported
    const imported: AlbumImport = last && last.rev === row.rev
      ? { ...last, rev: row.rev + 1, photos: [...last.photos.filter((photo) => !keys.has(photoKey(photo))), ...images] }
      : { rev: row.rev + 1, baseRev: row.rev, baseSaveId: row.save_id, photos: images }
    const { data: isSaved } = await admin.rpc('save_import', {
      p_owner: user.id, p_id: albumId, p_data: album, p_expected_rev: row.rev, p_imported: imported,
    }).throwOnError()
    if (isSaved) return true
    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
  }
  throw new Error(`The photos could not be added to the album in ${MAX_ATTEMPTS} attempts`)
}
