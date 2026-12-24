/** Makes the smaller versions of a photo, like `createAsset` in src/services/imageUploadService.ts does. */
import decodeHeic from 'heic-decode'
import sharp, { type Sharp } from 'sharp'
import {
  calculateThumbnailSize,
  PREVIEW_MAX_DIMENSION,
  PREVIEW_QUALITY,
  THUMBNAIL_MAX_DIMENSION,
  THUMBNAIL_QUALITY,
} from '../../src/utils/assetSizes'
import { HEIC } from './imageTypes'

export interface EncodedImage {
  data: Buffer
  mimeType: string
}

export interface Derivatives {
  /** Format of the original, found out from its bytes. */
  mimeType: string
  /** Size of the original as it is shown, after applying its EXIF orientation. */
  width: number
  height: number
  /** JPEG version in full size, if browsers can't show the original. */
  full: EncodedImage | null
  preview: EncodedImage
  thumb: EncodedImage
}

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']
const FULL_QUALITY = 0.92
/** 100 megapixels, twice the size of the largest phone photos. Larger ones would not fit in memory. */
const MAX_PIXELS = 100_000_000

function isHeic(original: Buffer): boolean {
  if (original.toString('latin1', 4, 8) !== 'ftyp') return false
  const brands = original.toString('latin1', 8, Math.min(original.readUInt32BE(0), 128))
  return !brands.includes('avif') && HEIC_BRANDS.some((brand) => brands.includes(brand))
}

/** Canvas on the client writes the format of the original too, and PNG for all that it can't write. */
function encode(image: Sharp, format: string | undefined, quality: number): Promise<EncodedImage> {
  const percent = Math.round(quality * 100)
  const encoded = async (output: Sharp, mimeType: string) => ({ data: await output.toBuffer(), mimeType })
  if (format === 'jpeg') return encoded(image.jpeg({ quality: percent }), 'image/jpeg')
  if (format === 'webp') return encoded(image.webp({ quality: percent }), 'image/webp')
  return encoded(image.png(), 'image/png')
}

export async function makeDerivatives(original: Buffer): Promise<Derivatives> {
  let source = original
  let full: EncodedImage | null = null
  // sharp comes without a decoder for HEIC, for patent reasons. This one applies the rotation itself.
  if (isHeic(original)) {
    const { width, height, data } = await decodeHeic({ buffer: original })
    if (width * height > MAX_PIXELS) throw new Error(`The photo is too large: ${width}x${height}`)
    full = await encode(sharp(Buffer.from(data.buffer), { raw: { width, height, channels: 4 } }), 'jpeg', FULL_QUALITY)
    source = full.data
  }

  const { format, autoOrient } = await sharp(source, { limitInputPixels: MAX_PIXELS }).metadata()
  const { width, height } = autoOrient
  const resize = (maxDimension: number, quality: number) => {
    const size = calculateThumbnailSize(width, height, maxDimension, maxDimension)
    const image = sharp(source, { limitInputPixels: MAX_PIXELS }).autoOrient()
    return encode(image.resize(size.width, size.height, { fit: 'fill' }), format, quality)
  }
  return {
    mimeType: full ? HEIC : format === 'heif' ? 'image/avif' : format === 'svg' ? 'image/svg+xml' : `image/${format}`,
    width,
    height,
    full,
    preview: await resize(PREVIEW_MAX_DIMENSION, PREVIEW_QUALITY),
    thumb: await resize(THUMBNAIL_MAX_DIMENSION, THUMBNAIL_QUALITY),
  }
}
