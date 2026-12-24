import { json } from '../lib/auth'
import { createPickerSession, getGoogleToken } from '../lib/google'
import { withGoogle } from '../lib/withGoogle'

/** Starts a session of the Google Photos picker, where the user picks photos. */
export default withGoogle(async ({ user, admin }) =>
  json(200, await createPickerSession(await getGoogleToken(admin, user.id))),
)
