import { createHash } from 'node:crypto'

const VIDEO_ID = /^video-[0-9a-f]{64}$/

/** The Asset ID of a video, from its ID at Google. A video is too large to be read for a hash of its content. */
export const toVideoId = (googleId: string): string => `video-${createHash('sha256').update(googleId).digest('hex')}`

export const isVideoId = (value: unknown): value is string => typeof value === 'string' && VIDEO_ID.test(value)
