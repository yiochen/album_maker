/** Draws spreads in print quality with the renderer of the app, on a canvas for Node. */
import { createCanvas, GlobalFonts, ImageData, type Canvas } from '@napi-rs/canvas'
import sharp from 'sharp'
import { APP_CONFIG } from '../../src/config'
import type { AlbumSettings, Spread } from '../../src/types'
import { resolveFontFace, type FontFaceFile } from '../../src/utils/fonts'
import { drawSpread, getSpreadSize, type RenderImage, type RenderPlatform } from '../../src/utils/spreadRenderer'
import type { PageSide } from './exports'
import { getFontPath } from './fontFiles'
import { setDpi } from './imageDpi'

export interface ExportFormat {
  format: 'jpeg' | 'png'
  /** 0 to 1. Only for JPEG. */
  quality: number
}

/** 100 megapixels, like in derivatives.ts. */
const MAX_PIXELS = 100_000_000
/**
 * Larger photos are made smaller while decoding, or a function with 1 GB of memory would crash. This
 * is still about twice as many pixels as a whole 12x12 inch spread has at 300 PPI.
 */
const MAX_DECODED_PIXELS = 50_000_000

/**
 * Each file is a family of its own. With several files in one family, this canvas ignores weight
 * and style, and draws bold and italic text with whichever file came last.
 */
const getFamilyName = (face: FontFaceFile) => `export-${face.file.replaceAll('/', '-')}`

const registered = new Set<string>()
function registerFont(face: FontFaceFile): void {
  const name = getFamilyName(face)
  if (registered.has(name)) return
  if (!GlobalFonts.registerFromPath(getFontPath(face), name)) throw new Error(`The font ${face.file} can't be read`)
  registered.add(name)
}

/** Browsers turn photos by their EXIF orientation and convert them to sRGB, so this does too. */
async function decodeImage(file: Buffer): Promise<RenderImage> {
  const source = sharp(file, { limitInputPixels: MAX_PIXELS })
  const { autoOrient } = await source.metadata()
  const scale = Math.sqrt(MAX_DECODED_PIXELS / (autoOrient.width * autoOrient.height))
  const upright = source.autoOrient()
  if (scale < 1) upright.resize(Math.round(autoOrient.width * scale), Math.round(autoOrient.height * scale), { fit: 'fill' })
  const { data, info: { width, height } } = await upright
    .toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true })
  const canvas = createCanvas(width, height)
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height), 0, 0)
  return {
    width,
    height,
    source: canvas as unknown as CanvasImageSource,
    // Does not wait for the garbage collector, which can't see how large it is.
    close: () => {
      canvas.width = 1
      canvas.height = 1
    },
  }
}

const createPlatform = (loadPhoto: (assetId: string) => Promise<Buffer>): RenderPlatform => ({
  loadFonts: async (faces) => faces.forEach(registerFont),
  getFont: (style, sizePx) => `${sizePx}px "${getFamilyName(resolveFontFace(style))}"`,
  loadImage: async ({ assetId }) => decodeImage(await loadPhoto(assetId)),
  // They are large, and functions have little memory.
  maxLoadedImages: 1,
})

const encode = async (canvas: Canvas, { format, quality }: ExportFormat): Promise<Buffer> => setDpi(
  format === 'png' ? await canvas.encode('png') : await canvas.encode('jpeg', Math.round(quality * 100)),
  APP_CONFIG.PPI,
)

/**
 * Draws a spread once, and returns the image of each requested part: a page, or null for the whole spread.
 * Throws if a photo or font is missing, rather than leave a hole in the print.
 */
export async function exportSpread(
  spread: Spread,
  settings: AlbumSettings,
  parts: (PageSide | null)[],
  format: ExportFormat,
  loadPhoto: (assetId: string) => Promise<Buffer>,
): Promise<Buffer[]> {
  const { width, pageWidth, pageHeight } = getSpreadSize(settings, APP_CONFIG.PPI)
  const canvas = createCanvas(width, pageHeight)
  const { hasMissingImages } = await drawSpread(
    canvas.getContext('2d') as unknown as OffscreenCanvasRenderingContext2D,
    spread, settings, { ppi: APP_CONFIG.PPI, format: format.format }, createPlatform(loadPhoto),
  )
  if (hasMissingImages) throw new Error(`Photos of spread ${spread.id} could not be drawn`)

  const files: Buffer[] = []
  for (const part of parts) {
    if (!part) {
      files.push(await encode(canvas, format))
      continue
    }
    const page = createCanvas(pageWidth, pageHeight)
    page.getContext('2d').drawImage(canvas, part === 'right' ? -pageWidth : 0, 0)
    files.push(await encode(page, format))
    page.width = 1
    page.height = 1
  }
  canvas.width = 1
  canvas.height = 1
  return files
}
