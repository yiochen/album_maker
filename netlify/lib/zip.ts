import { crc32 } from 'node:zlib'

const VERSION = 20
/** File names are in UTF-8. */
const FLAGS = 0x0800
/** Larger archives and files need another format that not every program can open. */
export const MAX_ZIP_BYTES = 0xffffffff
/** 1 January 1980, where dates in ZIP files begin. */
const DATE = 0x0021

/**
 * Makes a ZIP file piece by piece, so that only one of its files has to be in memory. It does not
 * compress, because images can't get any smaller.
 */
export async function* createZip(files: AsyncIterable<{ filename: string; data: Buffer }>): AsyncGenerator<Buffer> {
  const directory: Buffer[] = []
  let offset = 0
  for await (const { filename, data } of files) {
    const name = Buffer.from(filename)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(VERSION, 0)
    common.writeUInt16LE(FLAGS, 2)
    common.writeUInt16LE(DATE, 8)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(data.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(name.length, 22)
    yield Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, name])
    yield data

    const position = Buffer.alloc(14)
    position.writeUInt32LE(offset, 10)
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([VERSION, 0]), common, position, name]))
    offset += 30 + name.length + data.length
    if (offset > MAX_ZIP_BYTES) throw new Error('The ZIP file is too large')
  }
  const entries = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(directory.length, 8)
  end.writeUInt16LE(directory.length, 10)
  end.writeUInt32LE(entries.length, 12)
  end.writeUInt32LE(offset, 16)
  yield Buffer.concat([entries, end])
}
