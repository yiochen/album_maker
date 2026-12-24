import { withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { deleteExport } from '../lib/exports'
import { isUuid } from '../lib/uuid'

/** Stops an export if it is running, and deletes its files. */
export default withAssets(async (context, { id }) => {
  if (!isUuid(id)) return refuse(400, 'bad-request', 'The export is missing')
  await deleteExport(context, id)
  return json(200, {})
})
