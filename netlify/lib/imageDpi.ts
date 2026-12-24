import { crc32 } from 'node:zlib'

const INCHES_PER_METER = 39.3701
/** Signature (8 bytes) and IHDR, which is always first and 25 bytes long. */
const PNG_HEADER_BYTES = 33

/** Notes the resolution in a JPEG or PNG file, so that print programs show it at the right size. */
export function setDpi(file: Buffer, dpi: number): Buffer {
  if (file.readUInt16BE(0) === 0xffd8) {
    if (file.toString('latin1', 6, 11) !== 'JFIF\0') throw new Error('Expected a JFIF header')
    const result = Buffer.from(file)
    result.writeUInt8(1, 13) // Dots per inch
    result.writeUInt16BE(dpi, 14)
    result.writeUInt16BE(dpi, 16)
    return result
  }
  const content = Buffer.alloc(13)
  content.write('pHYs', 'latin1')
  const perMeter = Math.round(dpi * INCHES_PER_METER)
  content.writeUInt32BE(perMeter, 4)
  content.writeUInt32BE(perMeter, 8)
  content.writeUInt8(1, 12) // Per meter
  const chunk = Buffer.alloc(21)
  chunk.writeUInt32BE(9, 0)
  content.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(content), 17)
  return Buffer.concat([file.subarray(0, PNG_HEADER_BYTES), chunk, file.subarray(PNG_HEADER_BYTES)])
}
