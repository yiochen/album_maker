import type { HeicResult } from './heicWorker';

/**
 * Makes a JPEG in full size. Each photo gets a worker of its own: decoding takes a few hundred megabytes
 * of memory, which are only freed when the worker ends.
 */
export async function convertHeicToJpeg(file: Blob): Promise<Blob> {
    const worker = new Worker(new URL('./heicWorker.ts', import.meta.url), { type: 'module' });
    try {
        const result = await new Promise<HeicResult>((resolve, reject) => {
            worker.onmessage = ({ data }: MessageEvent<HeicResult>) => resolve(data);
            worker.onerror = ({ message }) => reject(new Error(message || 'The HEIC decoder could not be loaded'));
            worker.postMessage(file);
        });
        if ('error' in result) throw new Error(result.error);
        return result.jpeg;
    } finally {
        worker.terminate();
    }
}
