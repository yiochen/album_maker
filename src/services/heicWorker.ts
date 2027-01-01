import loadLibHeif from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

/** What the worker answers with. */
export type HeicResult = { jpeg: Blob } | { error: string };

const QUALITY = 0.92;

async function convert(file: Blob): Promise<Blob> {
    const images = new (loadLibHeif().HeifDecoder)().decode(new Uint8Array(await file.arrayBuffer()));
    const image = images.find((candidate) => candidate.is_primary()) ?? images[0];
    if (!image) throw new Error('No image found in the file');
    // Already turned the right way up.
    const pixels = new ImageData(image.get_width(), image.get_height());
    await new Promise<void>((resolve, reject) => {
        image.display(pixels, (result) => (result ? resolve() : reject(new Error('The image could not be decoded'))));
    });
    const canvas = new OffscreenCanvas(pixels.width, pixels.height);
    canvas.getContext('2d')!.putImageData(pixels, 0, 0);
    return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
}

self.onmessage = async ({ data }: MessageEvent<Blob>) => {
    let result: HeicResult;
    try {
        result = { jpeg: await convert(data) };
    } catch (error) {
        result = { error: String(error) };
    }
    self.postMessage(result);
};
