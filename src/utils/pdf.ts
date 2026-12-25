/** Makes PDF files whose pages are JPEG images. Browsers and the server both use it, so it has no dependencies. */

const POINTS_PER_INCH = 72;
/** Offsets have ten digits, so this is far below what the format allows, but not every program opens larger files. */
const MAX_PDF_BYTES = 0xffffffff;

const encoder = new TextEncoder();

/** Reads the size and number of color channels from the frame header of a JPEG file. */
function readJpegFrame(file: Uint8Array): { width: number; height: number; channels: number } {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    let position = 2;
    while (position + 9 < file.length && file[position] === 0xff) {
        const marker = file[position + 1];
        const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
        if (isFrame) {
            return { height: view.getUint16(position + 5), width: view.getUint16(position + 7), channels: file[position + 9] };
        }
        position += 2 + view.getUint16(position + 2);
    }
    throw new Error('Expected a JPEG file');
}

/** Text in UTF-16, which is how PDF files store any characters. */
const toPdfText = (text: string) => (
    `<FEFF${Array.from({ length: text.length }, (_, index) => text.charCodeAt(index).toString(16).padStart(4, '0')).join('')}>`
);

const toPoints = (pixels: number, ppi: number) => Number((pixels / ppi * POINTS_PER_INCH).toFixed(3));

/**
 * Makes a PDF file piece by piece, so that only one page has to be in memory. Each image fills a page
 * of its printed size. The images are stored as they are, without losing quality.
 */
export async function* createPdf(
    pages: AsyncIterable<Uint8Array<ArrayBuffer>>,
    { title, ppi }: { title: string; ppi: number },
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
    const offsets: number[] = [];
    let offset = 0;
    const count = (chunk: Uint8Array<ArrayBuffer>) => {
        offset += chunk.length;
        if (offset > MAX_PDF_BYTES) throw new Error('The PDF file is too large');
        return chunk;
    };
    const text = (value: string) => count(encoder.encode(value));
    const startObject = (id: number, content: string) => {
        offsets[id] = offset;
        return text(`${id} 0 obj\n${content}`);
    };
    const object = (id: number, content: string) => startObject(id, `${content}\nendobj\n`);

    // The comment has bytes that are not text, so that programs treat the file as binary.
    yield text('%PDF-1.4\n%âãÏÓ\n');
    const [catalogId, pagesId, infoId] = [1, 2, 3];
    const pageIds: number[] = [];
    let nextId = 4;
    for await (const image of pages) {
        const { width, height, channels } = readJpegFrame(image);
        if (channels !== 3) throw new Error('Expected a color JPEG file');
        const [pageId, contentId, imageId] = [nextId++, nextId++, nextId++];
        const [pageWidth, pageHeight] = [toPoints(width, ppi), toPoints(height, ppi)];
        const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Page Do Q`;
        pageIds.push(pageId);
        yield object(pageId, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Contents ${contentId} 0 R /Resources << /XObject << /Page ${imageId} 0 R >> >> >>`);
        yield object(contentId, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
        yield startObject(imageId, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`);
        yield count(image);
        yield text('\nendstream\nendobj\n');
    }
    yield object(pagesId, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`);
    yield object(infoId, `<< /Title ${toPdfText(title)} >>`);
    yield object(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

    const tableOffset = offset;
    // Each line of the table must have 20 bytes.
    const lines = Array.from({ length: nextId - 1 }, (_, index) => `${String(offsets[index + 1]).padStart(10, '0')} 00000 n \n`);
    yield text(`xref\n0 ${nextId}\n0000000000 65535 f \n${lines.join('')}`);
    yield text(`trailer\n<< /Size ${nextId} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${tableOffset}\n%%EOF\n`);
}
