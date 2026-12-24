export const HEIC = 'image/heic'

/** Whether the storage has a `full` version next to an original of this type, because browsers can't show it. */
export const hasFullVersion = (mimeType: string): boolean => mimeType === HEIC
