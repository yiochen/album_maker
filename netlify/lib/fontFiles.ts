import { existsSync } from 'node:fs'
import path from 'node:path'
import { FONT_VERSION, isLargeFont, resolveFontFamily, type FontFaceFile } from '../../src/utils/fonts'

/**
 * `included_files` in netlify.toml puts the files next to the function, in the same folders.
 * Large fonts use the compressed files of the browser, because functions have a size limit.
 */
export const getFontPath = (face: FontFaceFile): string => {
  const file = isLargeFont(resolveFontFamily(face.family))
    ? path.resolve('public/fonts', FONT_VERSION, `${face.file}.woff2`)
    : path.resolve('fonts', `${face.file}.ttf`)
  if (!existsSync(file)) throw new Error(`The font ${file} is missing`)
  return file
}
