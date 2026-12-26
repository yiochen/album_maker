/** Answer of `POST /.netlify/functions/google-speed-test`. Only for the speed test. */
export type SpeedTestAnswer =
    | { status: 'picking' }
    | { status: 'picked'; token: string; photos: { id: string; filename: string; baseUrl: string }[] };
