/** Finds text that the bundled fonts can't show. Browsers borrow such characters from the system, but the server has no other fonts. */
import { readFile } from 'node:fs/promises'
import { brotliDecompressSync } from 'node:zlib'
import type { Spread } from '../../src/types'
import { resolveFontFace, type FontFaceFile } from '../../src/utils/fonts'
import { getFontPath } from './fontFiles'

/** Finds the `cmap` table in a WOFF2 file, whose tables are compressed together, in the order of its directory. */
function readCompressedCmap(font: Buffer): Buffer {
  let position = 48
  const readLength = () => {
    let value = 0
    let byte
    do {
      byte = font[position++]
      value = value * 128 + (byte & 0x7f)
    } while (byte & 0x80)
    return value
  }
  let offset = 0
  let cmap: [start: number, end: number] | undefined
  for (let index = 0; index < font.readUInt16BE(12); index++) {
    const flags = font[position++]
    // Common tables have a number instead of a name: 0 is cmap, 10 is glyf and 11 is loca.
    const table = flags & 0x3f
    if (table === 0x3f) position += 4
    const version = flags >> 6
    let length = readLength()
    const isTransformed = table === 10 || table === 11 ? version !== 3 : version !== 0
    if (isTransformed) length = readLength()
    if (table === 0) cmap = [offset, offset + length]
    offset += length
  }
  if (!cmap) throw new Error('The font has no cmap table')
  return brotliDecompressSync(font.subarray(position, position + font.readUInt32BE(20))).subarray(...cmap)
}

function readCmap(font: Buffer): Buffer {
  if (font.toString('latin1', 0, 4) === 'wOF2') return readCompressedCmap(font)
  const tableCount = font.readUInt16BE(4)
  const tables = Array.from({ length: tableCount }, (_, index) => 12 + index * 16)
  const entry = tables.find((position) => font.toString('latin1', position, position + 4) === 'cmap')
  if (entry === undefined) throw new Error('The font has no cmap table')
  return font.subarray(font.readUInt32BE(entry + 8))
}

/** Ranges of characters (first, last) in a `cmap` table. */
function readRanges(cmap: Buffer): [number, number][] {
  const ranges: [number, number][] = []
  for (let index = 0; index < cmap.readUInt16BE(2); index++) {
    const table = cmap.readUInt32BE(4 + index * 8 + 4)
    const format = cmap.readUInt16BE(table)
    if (format === 12) {
      for (let group = 0; group < cmap.readUInt32BE(table + 12); group++) {
        const position = table + 16 + group * 12
        ranges.push([cmap.readUInt32BE(position), cmap.readUInt32BE(position + 4)])
      }
    } else if (format === 4) {
      const doubleCount = cmap.readUInt16BE(table + 6)
      for (let segment = 0; segment < doubleCount; segment += 2) {
        const last = cmap.readUInt16BE(table + 14 + segment)
        const first = cmap.readUInt16BE(table + 16 + doubleCount + segment)
        const delta = table + 16 + 2 * doubleCount + segment
        const rangeOffset = delta + doubleCount
        const offset = cmap.readUInt16BE(rangeOffset)
        for (let code = first; code <= last && code !== 0xffff; code++) {
          // Characters inside of a segment can be missing too: their glyph is 0.
          const glyph = offset === 0
            ? (code + cmap.readUInt16BE(delta)) & 0xffff
            : cmap.readUInt16BE(rangeOffset + offset + (code - first) * 2)
          if (glyph !== 0) ranges.push([code, code])
        }
      }
    }
  }
  return ranges
}

const coverages = new Map<string, Promise<[number, number][]>>()
function getRanges(face: FontFaceFile): Promise<[number, number][]> {
  let ranges = coverages.get(face.file)
  if (!ranges) {
    ranges = readFile(getFontPath(face)).then((font) => readRanges(readCmap(font)))
    coverages.set(face.file, ranges)
  }
  return ranges
}

/** The characters that would be missing. */
export async function findUnsupportedCharacters(spreads: Spread[]): Promise<string[]> {
  const missing = new Set<string>()
  for (const element of spreads.flatMap((spread) => spread.elements)) {
    if (element.type !== 'text') continue
    for (const run of element.content.runs) {
      const ranges = await getRanges(resolveFontFace({ ...element.content.defaultStyle, ...run.style }))
      for (const character of run.text) {
        const code = character.codePointAt(0)!
        // Line breaks are not drawn.
        if (code >= 0x20 && !ranges.some(([first, last]) => code >= first && code <= last)) missing.add(character)
      }
    }
  }
  return [...missing]
}
