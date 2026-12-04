// Director embeds fonts as PFR1 (Bitstream's Portable Font Resource) in the
// XMED child of font Xtra members. We read the font's bitmap strikes, which
// Director draws when the text's size matches one. The outline glyphs use a
// PFR1 encoding we don't decode yet.

import { getView } from './bytes.js'

export function readFont(bytes) {
  const reader = createReader(bytes)
  // 1. The header, for the logical font and the glyphs:
  reader.offset = 19
  const logicalFontOffset = reader.read(3)
  reader.offset = 35
  const glyphsOffset = reader.read(3)
  // 2. The logical font: a 4×i24 matrix and a flags byte without extras,
  // then the physical font's size and offset:
  reader.offset = logicalFontOffset + 13
  const physicalFontSize = reader.read(2)
  const physicalFontOffset = reader.read(3)
  // 3. The physical font: font id, outline and metrics resolution, bounding
  // box and flags, extra items with the bitmap strike, then aux data, blue
  // values and standard stems before the characters:
  reader.offset = physicalFontOffset + 2
  const resolution = reader.read(2)
  const metricsResolution = reader.read(2)
  const [, yMin, , yMax] = [0, 0, 0, 0].map(() => reader.readSigned(2))
  const flags = reader.read(1)
  let width = flags & 0x04 ? 0 : reader.readSigned(2)
  let strikes = []
  if (flags & 0x80) {
    for (let count = reader.read(1); count > 0; count--) {
      const size = reader.read(1)
      const type = reader.read(1)
      const end = reader.offset + size
      if (type === 1) {
        strikes = readStrikes(reader)
      }
      reader.offset = end
    }
  }
  reader.offset += reader.read(3)
  reader.offset += reader.read(1) * 2 + 6
  // 4. The characters' set widths, delta-encoded in PFR1: a flag byte holds
  // two bits each for the code, width, size and offset fields:
  const widths = new Map()
  let code = -1
  for (let count = reader.read(2); count > 0; count--) {
    const flags = reader.read(1)
    const codeMode = flags & 0x03
    code += 1 + (codeMode === 1 || codeMode === 2 ? reader.read(codeMode) : 0)
    const widthMode = (flags >> 2) & 0x03
    width =
      widthMode === 1
        ? width + reader.read(1)
        : widthMode === 2
          ? width - reader.read(1)
          : widthMode === 3
            ? reader.readSigned(2)
            : width
    reader.offset += ((flags >> 4) & 0x03) === 3 ? 2 : 1
    reader.offset += flags >> 6
    widths.set(code, width)
  }
  // 5. The bitmap characters of each strike, after the physical font:
  const getGlyphs = strike => {
    const glyphs = new Map()
    reader.offset = physicalFontOffset + physicalFontSize + strike.offset
    for (let i = 0; i < strike.count; i++) {
      const code = reader.read(strike.codeSize)
      reader.offset += strike.sizeSize
      const offset = reader.read(strike.offsetSize)
      const next = reader.offset
      reader.offset = glyphsOffset + offset
      const advance = widths.get(code) * strike.size / metricsResolution
      glyphs.set(code, readGlyph(reader, Math.round(advance)))
      reader.offset = next
    }
    return glyphs
  }
  return {
    unitsPerEm: resolution,
    ascent: yMax,
    descent: -yMin,
    strikes: new Map(strikes.map(strike => [strike.size, getGlyphs(strike)]))
  }
}

// The bitmap section's strikes, one per pixel size, with the byte sizes of
// the fields in their character tables:
function readStrikes(reader) {
  reader.offset += 3
  const flags = reader.read(1)
  return Array.from({ length: reader.read(1) }, () => {
    const size = reader.read(flags & 0x01 ? 2 : 1)
    reader.offset += flags & 0x02 ? 2 : 1
    const entryFlags = reader.read(1)
    reader.offset += flags & 0x04 ? 3 : 2
    return {
      size,
      offset: reader.read(flags & 0x08 ? 3 : 2),
      count: reader.read(flags & 0x10 ? 2 : 1),
      codeSize: entryFlags & 0x01 ? 2 : 1,
      sizeSize: entryFlags & 0x02 ? 2 : 1,
      offsetSize: entryFlags & 0x04 ? 3 : 2
    }
  })
}

// A bitmap glyph: a flags byte with two bits each for the formats of its
// position, size, advance and image, then the image, rows from the bottom.
// The path draws a subpath per run of pixels, y down from the baseline:
function readGlyph(reader, advance) {
  const flags = reader.read(1)
  const positionFormat = flags & 0x03
  let x
  let y
  if (positionFormat === 0) {
    const byte = reader.read(1)
    x = toSigned(byte >> 4, 4)
    y = toSigned(byte & 0x0f, 4)
  } else {
    x = reader.readSigned(positionFormat)
    y = reader.readSigned(positionFormat)
  }
  const sizeFormat = (flags >> 2) & 0x03
  let width = 0
  let height = 0
  if (sizeFormat === 1) {
    const byte = reader.read(1)
    width = byte >> 4
    height = byte & 0x0f
  } else if (sizeFormat > 1) {
    width = reader.read(sizeFormat - 1)
    height = reader.read(sizeFormat - 1)
  }
  const advanceFormat = (flags >> 4) & 0x03
  if (advanceFormat) {
    // In 1/256 pixels, but whole pixels when one byte:
    advance =
      advanceFormat === 1
        ? reader.readSigned(1)
        : reader.readSigned(advanceFormat) / 256
  }
  const pixels = readPixels(reader, width * height, flags >> 6)
  let path = ''
  for (let row = height - 1; row >= 0; row--) {
    const top = -(y + row + 1)
    for (let column = 0; column < width; column++) {
      if (pixels[row * width + column]) {
        const start = column
        while (pixels[row * width + column + 1] && column + 1 < width) {
          column++
        }
        const length = column - start + 1
        path += `M${x + start},${top}h${length}v1h-${length}z`
      }
    }
  }
  return { advance, path }
}

// Images are packed bits, or runs alternating between unset and set pixels,
// in nibbles or bytes:
function readPixels(reader, count, format) {
  const pixels = []
  if (format === 0) {
    for (let i = 0; i < count; i++) {
      const byte = reader.bytes[reader.offset + (i >> 3)]
      pixels.push((byte >> (7 - (i & 7))) & 1)
    }
  } else {
    let pixel = 0
    while (pixels.length < count) {
      const byte = reader.read(1)
      const runs = format === 1 ? [byte >> 4, byte & 0x0f] : [byte]
      for (const run of runs) {
        pixels.push(...Array(run).fill(pixel))
        pixel ^= 1
      }
    }
  }
  return pixels
}

function createReader(bytes) {
  const view = getView(bytes)
  return {
    bytes,
    offset: 0,
    read(size) {
      let value = 0
      for (let i = 0; i < size; i++) {
        value = value * 256 + view.getUint8(this.offset++)
      }
      return value
    },
    readSigned(size) {
      return toSigned(this.read(size), size * 8)
    }
  }
}

function toSigned(value, bits) {
  return value >= 2 ** (bits - 1) ? value - 2 ** bits : value
}
