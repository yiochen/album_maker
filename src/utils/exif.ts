import exifr from 'exifr';
import { isHeic } from './heic';

/** exifr refuses HEIC files with a longer first box. Those of an iPhone 18 Pro have one of 52 bytes. */
const LONGEST_FIRST_BOX = 50;
const SHORT_FIRST_BOX = 24;

/** Makes the rest of the first box one to skip, so that everything else stays at its place in the file. */
async function shortenFirstBox(file: Blob): Promise<Blob> {
    const start = new Uint8Array(await file.slice(0, 128).arrayBuffer());
    if (!isHeic(start)) return file;
    const view = new DataView(start.buffer);
    const size = view.getUint32(0);
    if (size <= LONGEST_FIRST_BOX || size > start.length) return file;
    view.setUint32(0, SHORT_FIRST_BOX);
    // The list of formats, of which exifr looks for this one.
    start.set(new TextEncoder().encode('mif1heic'), 16);
    view.setUint32(SHORT_FIRST_BOX, size - SHORT_FIRST_BOX);
    start.set(new TextEncoder().encode('free'), SHORT_FIRST_BOX + 4);
    return new Blob([start, file.slice(start.length)], { type: file.type });
}

/** What the camera wrote into a photo's file. Throws for formats that are not supported, such as WebP. */
export async function readExif(file: Blob, options?: Parameters<typeof exifr.parse>[1]): Promise<Record<string, unknown> | undefined> {
    return exifr.parse(await shortenFirstBox(file), options);
}
