import { withAssets } from '../lib/assets'
import { json, refuse } from '../lib/auth'
import { isVideoId } from '../lib/videoId'
import { getVideoUrls } from '../lib/videos'

/** Gives out short-lived URLs for a video of the user, to choose a frame from. */
export default withAssets(async (context, { id }) => (
  isVideoId(id) ? json(200, await getVideoUrls(context, id)) : refuse(400, 'bad-request', 'This is not a video')
))
