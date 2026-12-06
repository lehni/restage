import { getPalette } from './palettes.js'

// Lingo may give bitmaps images of their own, which replace their pixels:
export function decodeBitmap(movie, member) {
  const { width, height, image } = member
  if (image) {
    return { width, height, rgba: image.rgba.slice() }
  } else {
    const rgba = new Uint8ClampedArray(width * height * 4)
    if (rgba.length) {
      decodePixels(movie, member, rgba)
    }
    return { width, height, rgba }
  }
}

function decodePixels(movie, member, rgba) {
  const { container } = movie
  const { width, height, depth, rowBytes } = member
  const data = container.getChild(member.index, 'BITD')
  const rows = unpack(data, rowBytes * height)
  const setPixel = (x, y, r, g, b, a = 255) => {
    const offset = (y * width + x) * 4
    rgba[offset] = r
    rgba[offset + 1] = g
    rgba[offset + 2] = b
    rgba[offset + 3] = a
  }
  if (depth <= 8) {
    // Palette indices, packed MSB first. 1-bit bitmaps are black on white:
    const palette =
      depth === 1
        ? Uint8Array.of(255, 255, 255, 0, 0, 0)
        : getPalette(movie, member.palette, depth)
    const mask = (1 << depth) - 1
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = x * depth
        const byte = rows[y * rowBytes + (bit >> 3)]
        const index = (byte >> (8 - depth - (bit & 7))) & mask
        setPixel(
          x, y,
          palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2]
        )
      }
    }
  } else if (depth === 16) {
    // Each row holds the high bytes of all pixels, then the low bytes, of
    // xRRRRRGG GGGBBBBB colors:
    const getChannel = value => (value << 3) | (value >> 2)
    for (let y = 0; y < height; y++) {
      const row = y * rowBytes
      for (let x = 0; x < width; x++) {
        const color = (rows[row + x] << 8) | rows[row + width + x]
        setPixel(
          x, y,
          getChannel((color >> 10) & 31),
          getChannel((color >> 5) & 31),
          getChannel(color & 31)
        )
      }
    }
  } else if (depth === 32) {
    // Packed rows hold the planes A, R, G and B one after the other, unpacked
    // ones A, R, G and B per pixel:
    const isPacked = rows !== data
    for (let y = 0; y < height; y++) {
      const row = y * rowBytes
      for (let x = 0; x < width; x++) {
        const [a, r, g, b] = [0, 1, 2, 3].map(
          channel =>
            rows[isPacked ? row + channel * width + x : row + x * 4 + channel]
        )
        setPixel(x, y, r, g, b, a)
      }
    }
  } else {
    throw new Error(`Unsupported bitmap depth: '${depth}'.`)
  }
  // An ALFA child carries a separate 8-bit alpha channel, its rows padded to
  // even widths:
  const alfa = container.getChild(member.index, 'ALFA')
  if (alfa) {
    const rowLength = width + (width % 2)
    const alpha = unpack(alfa, rowLength * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        rgba[(y * width + x) * 4 + 3] = alpha[y * rowLength + x]
      }
    }
  }
  // Director ignores alpha channels that are all transparent, as the
  // playground's library colour has:
  if (depth === 32 && rgba.every((value, index) => index % 4 < 3 || !value)) {
    for (let i = 3; i < rgba.length; i += 4) {
      rgba[i] = 255
    }
  }
}

function unpack(data, length) {
  // Data that already has the full length is stored uncompressed, the rest is
  // PackBits RLE: n < 128 copies n + 1 bytes, n > 128 repeats the next byte
  // 257 - n times.
  if (data.length === length) {
    return data
  } else {
    const result = new Uint8Array(length)
    let position = 0
    for (let i = 0; i < data.length && position < length;) {
      const count = data[i++]
      if (count < 128) {
        result.set(data.subarray(i, i + count + 1), position)
        position += count + 1
        i += count + 1
      } else if (count > 128) {
        result.fill(data[i++], position, position + 257 - count)
        position += 257 - count
      }
    }
    return result
  }
}
