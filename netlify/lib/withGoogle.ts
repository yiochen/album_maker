import { withAssets, type AssetContext } from './assets'
import { refuse } from './auth'
import { forgetGoogle, isGoogleConfigured, NotConnectedError } from './google'

/** Wraps a function that works with an allow-listed user's Google Photos. */
export const withGoogle = (handle: (context: AssetContext, body: Record<string, unknown>) => Promise<Response>) =>
  withAssets(async (context, body) => {
    if (!isGoogleConfigured()) return refuse(503, 'not-configured', 'Importing from Google Photos is not set up')
    try {
      return await handle(context, body)
    } catch (error) {
      if (!(error instanceof NotConnectedError)) throw error
      // So that the app asks to sign in again, even if the token looks fine.
      await forgetGoogle(context.admin, context.user.id)
      return refuse(409, 'google-not-connected', error.message)
    }
  })
