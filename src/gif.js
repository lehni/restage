import { concat } from './bytes.js'

// Write an image as a GIF of its own colours, in a palette of up to 256, its
// pixels as indexes into it, packed with LZW:
export function encodeGif({ width, height, rgba }) {
  const colorIndexes = new Map()
  const indexes = new Uint8Array(width * height)
  for (let index = 0; index < indexes.length; index++) {
    const [red, green, blue] = rgba.subarray(index * 4, index * 4 + 3)
    const color = (red << 16) | (green << 8) | blue
    if (!colorIndexes.has(color)) {
      colorIndexes.set(color, colorIndexes.size)
    }
    indexes[index] = colorIndexes.get(color)
  }
  if (colorIndexes.size > 256) {
    throw new Error(`Unable to write ${colorIndexes.size} colours as GIF.`)
  }
  // Palettes hold a power of two colours, at least two:
  const bits = Math.max(1, Math.ceil(Math.log2(colorIndexes.size)))
  const palette = new Uint8Array(3 << bits)
  for (const [color, index] of colorIndexes) {
    palette.set([color >> 16, (color >> 8) & 0xff, color & 0xff], index * 3)
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  header.set([...'GIF89a'].map(char => char.charCodeAt(0)))
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  // A global palette of 8-bit colours:
  header[10] = 0xf0 | (bits - 1)
  const descriptor = new Uint8Array(10)
  const descriptorView = new DataView(descriptor.buffer)
  descriptor[0] = 0x2c
  descriptorView.setUint16(5, width, true)
  descriptorView.setUint16(7, height, true)
  // LZW starts with codes of at least 2 bits:
  const minCodeSize = Math.max(2, bits)
  return concat([
    header,
    palette,
    descriptor,
    Uint8Array.of(minCodeSize),
    ...getBlocks(compress(indexes, minCodeSize)),
    Uint8Array.of(0, 0x3b)
  ])
}

// LZW as GIF has it: codes grow from a bit more than the indexes up to 12
// bits, and start over with a clear code when they run out:
function compress(indexes, minCodeSize) {
  const clearCode = 1 << minCodeSize
  const endCode = clearCode + 1
  const bytes = []
  let buffer = 0
  let bufferBits = 0
  let codeSize = minCodeSize + 1
  let nextCode = endCode + 1
  let codes = new Map()
  const write = code => {
    buffer |= code << bufferBits
    bufferBits += codeSize
    while (bufferBits >= 8) {
      bytes.push(buffer & 0xff)
      buffer >>= 8
      bufferBits -= 8
    }
  }
  write(clearCode)
  let prefix = indexes[0]
  for (let index = 1; index < indexes.length; index++) {
    const key = (prefix << 8) | indexes[index]
    const code = codes.get(key)
    if (code !== undefined) {
      prefix = code
    } else {
      write(prefix)
      if (nextCode === 4096) {
        write(clearCode)
        codes = new Map()
        codeSize = minCodeSize + 1
        nextCode = endCode + 1
      } else {
        if (nextCode >= 1 << codeSize) {
          codeSize++
        }
        codes.set(key, nextCode++)
      }
      prefix = indexes[index]
    }
  }
  write(prefix)
  write(endCode)
  if (bufferBits > 0) {
    bytes.push(buffer & 0xff)
  }
  return Uint8Array.from(bytes)
}

// GIF data comes in blocks of up to 255 bytes, each after its length:
function getBlocks(data) {
  const blocks = []
  for (let offset = 0; offset < data.length; offset += 255) {
    const block = data.subarray(offset, offset + 255)
    blocks.push(Uint8Array.of(block.length), block)
  }
  return blocks
}
