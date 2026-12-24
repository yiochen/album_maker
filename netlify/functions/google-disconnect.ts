import type { GoogleDisconnectAnswer } from '../../src/types/server'
import { json } from '../lib/auth'
import { disconnectGoogle } from '../lib/google'
import { withGoogle } from '../lib/withGoogle'

/** Forgets the access to the user's Google Photos, and has Google end it. */
export default withGoogle(async ({ user, admin }) =>
  json(200, { isRevoked: await disconnectGoogle(admin, user.id) } satisfies GoogleDisconnectAnswer),
)
