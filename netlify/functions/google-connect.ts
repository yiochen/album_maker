import type { GoogleConnectAnswer } from '../../src/types/server'
import { json, refuse } from '../lib/auth'
import { connectGoogle, getGoogleAccess, GoogleRefusedError } from '../lib/google'
import { withGoogle } from '../lib/withGoogle'

const DEFAULT_REDIRECT_URI = 'https://photobookmaker.netlify.app'

/** Keeps the access to Google Photos that the user has just given in Google's sign-in window. */
export default withGoogle(async ({ user, admin, request }, { code, purpose }) => {
  if (typeof code !== 'string' || !code) return refuse(400, 'bad-request', 'The code is missing')
  // Google checks that this is the page which got the code.
  const redirectUri = request.headers.get('Origin') ?? process.env.GOOGLE_REDIRECT_URI ?? DEFAULT_REDIRECT_URI
  try {
    await connectGoogle(admin, user.id, code, redirectUri, purpose === 'export' ? 'export' : 'import')
  } catch (error) {
    if (!(error instanceof GoogleRefusedError)) throw error
    console.warn('Connecting to Google failed:', error)
    return refuse(400, 'bad-request', error.message)
  }
  return json(200, await getGoogleAccess(admin, user.id) satisfies GoogleConnectAnswer)
})
