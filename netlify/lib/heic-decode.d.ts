declare module 'heic-decode' {
  interface DecodedImage {
    width: number
    height: number
    /** RGBA */
    data: Uint8ClampedArray
  }
  export default function decode(input: { buffer: Uint8Array }): Promise<DecodedImage>
}
