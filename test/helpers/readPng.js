import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

// Only the plain RGBA8 PNGs with filter 0 that the Python reference tools and
// encodePng() write, not a general PNG reader.
export function readPng(pathOrBytes) {
  const bytes =
    typeof pathOrBytes === 'string'
      ? readFileSync(pathOrBytes)
      : Buffer.from(pathOrBytes)
  let width = 0
  let height = 0
  const chunks = []
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
    } else if (type === 'IDAT') {
      chunks.push(data)
    }
    offset += length + 12
  }
  const raw = inflateSync(Buffer.concat(chunks))
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1)
    if (raw[row] !== 0) {
      throw new Error(`Unsupported PNG filter: '${raw[row]}'.`)
    }
    rgba.set(raw.subarray(row + 1, row + 1 + width * 4), y * width * 4)
  }
  return { width, height, rgba }
}
