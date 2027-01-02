import sharp from 'sharp'

/** The pattern has no details, so it can be small. The ID may ask for any size. */
const MAX_DIMENSION = 1500

/** Like `generateDummyColor` in src/sw.ts, but without the label, which would need a font. */
export function drawDummyPhoto({ color, width, height }: { color: string; width: number; height: number }): Promise<Buffer> {
  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height))
  const [w, h] = [width, height].map((length) => Math.max(1, Math.round(length * scale)))
  const tile = Math.max(1, Math.min(w, h) / 10)
  return sharp(Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <pattern id="tiles" width="${tile * 2}" height="${tile * 2}" patternUnits="userSpaceOnUse">
        <path d="M0 0h${tile}v${tile}H0zM${tile} ${tile}h${tile}v${tile}h-${tile}z" fill="#fff" fill-opacity=".1"/>
      </pattern>
      <rect width="100%" height="100%" fill="${color}"/><rect width="100%" height="100%" fill="url(#tiles)"/>
    </svg>`)).png().toBuffer()
}
