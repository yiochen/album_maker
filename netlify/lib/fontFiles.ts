import { existsSync } from 'node:fs'
import path from 'node:path'
import type { FontFaceFile } from '../../src/utils/fonts'

/** `included_files` in netlify.toml puts the files next to the function, in the same folders. */
export const getFontPath = (face: FontFaceFile): string => {
  const file = path.resolve('fonts', `${face.file}.ttf`)
  if (!existsSync(file)) throw new Error(`The font ${file} is missing`)
  return file
}
