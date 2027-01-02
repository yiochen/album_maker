import type { Album } from '../../src/types'
import { MAX_EXPORT_FILES, type ExportCreateRequest, type ExportFormat } from '../../src/types/server'
import { collectAssetIds } from '../../src/utils/albumAssets'
import { parseDummyAssetId } from '../../src/utils/assets'
import { findUnsupportedCharacters } from '../../src/utils/fonts'
import { startBackground, withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { deleteExport, describeExport, listExports } from '../lib/exports'
import { getGoogleAccess } from '../lib/google'
import { isUuid } from '../lib/uuid'

const MAX_NAME_LENGTH = 200
/** More IDs do not fit in the address of a database query. */
const IDS_PER_QUERY = 50

const FORMATS: unknown[] = ['jpeg', 'png', 'pdf'] satisfies ExportFormat[]

/** Safe in a ZIP file: it can't lead out of the folder where somebody unpacks it. */
const isFilename = (value: unknown): value is string =>
  // eslint-disable-next-line no-control-regex
  typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME_LENGTH && !/[/\\\x00-\x1f]/.test(value) && !/^\.+$/.test(value)

function isRequest(body: Record<string, unknown>): body is Record<string, unknown> & ExportCreateRequest {
  const { albumId, rev, name, format, quality, files, isForGoogle } = body
  return isUuid(albumId) && Number.isInteger(rev) && isFilename(name) && FORMATS.includes(format)
    && [undefined, false, true].includes(isForGoogle as boolean | undefined) && !(isForGoogle && format === 'pdf')
    && typeof quality === 'number' && quality > 0 && quality <= 1
    && Array.isArray(files) && files.length > 0 && files.length <= MAX_EXPORT_FILES
    && files.every((file) => typeof file?.spreadId === 'string' && [null, 'left', 'right'].includes(file.side) && isFilename(file.filename))
}

/** Exports an album in the background. */
export default withAssets(async (context, body) => {
  if (!isRequest(body)) return refuse(400, 'bad-request', 'Not a valid export')
  const { user, admin, request } = context
  const { albumId, rev, name, format, quality, files, isForGoogle = false } = body
  if (new Set(files.map(({ filename }) => filename.toLowerCase())).size < files.length) {
    return refuse(400, 'bad-request', 'Two files have the same name')
  }

  if (isForGoogle && (await getGoogleAccess(admin, user.id)).googleAlbums !== 'connected') {
    return refuse(409, 'google-not-connected', 'There is no access to add albums to Google Photos')
  }

  const { data: row } = await admin.from('albums').select('data, rev')
    .eq('owner_id', user.id).eq('id', albumId).is('deleted_at', null).maybeSingle().throwOnError()
  if (!row || row.rev !== rev) return refuse(409, 'album-changed', 'The server has another version of the album')
  const album = row.data as Album
  const wanted = new Set(files.map(({ spreadId }) => spreadId))
  const spreads = album.spreads.filter(({ id }) => wanted.has(id))
  if (spreads.length < wanted.size) return refuse(400, 'bad-request', 'The album does not have all of these spreads')

  const characters = [...new Set(spreads.flatMap(({ elements }) => elements).flatMap(
    (element) => (element.type === 'text' ? findUnsupportedCharacters(element.content) : []),
  ))]
  if (characters.length > 0) {
    return refuse(409, 'unsupported-text', characters.slice(0, 10).join(' '))
  }
  // Nobody uploads the photos of the test source. They are drawn.
  const assetIds = [...collectAssetIds({ ...album, spreads, imagePool: [] })].filter((id) => !parseDummyAssetId(id))
  for (let start = 0; start < assetIds.length; start += IDS_PER_QUERY) {
    const ids = assetIds.slice(start, start + IDS_PER_QUERY)
    const { data: ready } = await admin.from('assets').select('id')
      .eq('owner_id', user.id).eq('status', 'ready').in('id', ids).throwOnError()
    if (ready.length < ids.length) return refuse(409, 'not-uploaded', 'Some photos are not on the server yet')
  }

  const { data: job } = await admin.from('export_jobs').insert({
    owner_id: user.id, album_id: albumId, album_rev: rev, settings: album.settings, spreads, name, format, quality,
    is_for_google: isForGoogle,
  }).select('id').single().throwOnError()
  try {
    await admin.from('export_items').insert(files.map(({ spreadId, side, filename }, position) => (
      { job_id: job.id, position, spread_id: spreadId, side, filename }
    ))).throwOnError()
    await startBackground(request, 'export-run-background', { jobId: job.id })
  } catch (error) {
    await deleteExport(context, job.id)
    throw error
  }
  const created = (await listExports(context, albumId)).find(({ id }) => id === job.id)!
  return json(200, await describeExport(context, created))
})
