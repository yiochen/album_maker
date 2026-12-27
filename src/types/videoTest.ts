/** Answers of `POST /.netlify/functions/google-video-test`. Only for the video test. */
export interface TestVideo {
    id: string;
    filename: string;
    mimeType: string;
    baseUrl: string;
    /** What Google says about the original. */
    width?: number;
    height?: number;
    fps?: number;
    /** Google only gives out videos that are `READY`. */
    processingStatus?: string;
}

export type VideoListAnswer =
    | { status: 'picking' }
    | { status: 'picked'; token: string; videos: TestVideo[] };

export type VideoCopyAnswer =
    | { status: 'running' }
    | { status: 'failed'; error: string }
    /** `url` works for an hour. */
    | { status: 'done'; url: string; bytes: number; mimeType: string; ms: number };

/**
 * What to ask Google for. `dv` is the only one in Google's documentation. The others are said to be
 * 360p and 720p, and may not work.
 */
export type VideoVersion = 'dv' | 'm18' | 'm22';

/** Most videos in one test. */
export const MAX_TEST_VIDEOS = 3;
