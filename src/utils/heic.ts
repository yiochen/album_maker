/** Shared with the server, so it may not import anything. */

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'];

/** Goes by the first bytes of a file, as names and types are often missing or wrong. AVIF files are alike, but browsers show those. */
export function isHeic(start: Uint8Array): boolean {
    const text = String.fromCharCode(...start.subarray(0, 128));
    if (text.slice(4, 8) !== 'ftyp') return false;
    const boxSize = new DataView(start.buffer, start.byteOffset).getUint32(0);
    const brands = text.slice(8, Math.min(boxSize, 128));
    return !brands.includes('avif') && HEIC_BRANDS.some((brand) => brands.includes(brand));
}
