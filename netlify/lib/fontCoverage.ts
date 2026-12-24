/** Finds text that the bundled fonts can't show. Browsers borrow such characters from the system, but the server has no other fonts. */
import { readFile } from 'node:fs/promises'
import type { Spread } from '../../src/types'
import { resolveFontFace, type FontFaceFile } from '../../src/utils/fonts'
import { getFontPath } from './fontFiles'

/** Ranges of characters (first, last) in the `cmap` table of a TrueType font. */
function readRanges(font: Buffer): [number, number][] {
  const tableCount = font.readUInt16BE(4)
  const tables = Array.from({ length: tableCount }, (_, index) => 12 + index * 16)
  const entry = tables.find((position) => font.toString('latin1', position, position + 4) === 'cmap')
  if (entry === undefined) throw new Error('The font has no cmap table')
  const cmap = font.readUInt32BE(entry + 8)
  const ranges: [number, number][] = []
  for (let index = 0; index < font.readUInt16BE(cmap + 2); index++) {
    const table = cmap + font.readUInt32BE(cmap + 4 + index * 8 + 4)
    const format = font.readUInt16BE(table)
    if (format === 12) {
      for (let group = 0; group < font.readUInt32BE(table + 12); group++) {
        const position = table + 16 + group * 12
        ranges.push([font.readUInt32BE(position), font.readUInt32BE(position + 4)])
      }
    } else if (format === 4) {
      const doubleCount = font.readUInt16BE(table + 6)
      for (let segment = 0; segment < doubleCount; segment += 2) {
        const last = font.readUInt16BE(table + 14 + segment)
        const first = font.readUInt16BE(table + 16 + doubleCount + segment)
        const delta = table + 16 + 2 * doubleCount + segment
        const rangeOffset = delta + doubleCount
        const offset = font.readUInt16BE(rangeOffset)
        for (let code = first; code <= last && code !== 0xffff; code++) {
          // Characters inside of a segment can be missing too: their glyph is 0.
          const glyph = offset === 0
            ? (code + font.readUInt16BE(delta)) & 0xffff
            : font.readUInt16BE(rangeOffset + offset + (code - first) * 2)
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
    ranges = readFile(getFontPath(face)).then(readRanges)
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
