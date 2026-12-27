/** Only for the video test on a deploy preview, not for master. */
import { MAX_TEST_VIDEOS, type VideoVersion } from '../../src/types/videoTest'

/** The same few names every time, so a new test overwrites the last one and nothing piles up. */
export const slotNames = (slot: number, version: VideoVersion) => {
  const video = `video-test-${slot}${version === 'dv' ? '' : `-${version}`}`
  return { video, note: `${video}.json` }
}

export const VERSIONS: VideoVersion[] = ['dv', 'm18', 'm22']
export const isVersion = (value: unknown): value is VideoVersion => (VERSIONS as unknown[]).includes(value)

export const isSlot = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < MAX_TEST_VIDEOS

/** Written when a copy has ended. */
export interface CopyNote {
  runId: string
  error?: string
  bytes: number
  mimeType: string
  ms: number
}
