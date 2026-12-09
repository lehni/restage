// Director embeds fonts as PFR1 (Bitstream's Portable Font Resource) in the
// XMED child of font Xtra members. We read the font's bitmap strikes, which
// Director draws when the text's size matches one, and its outline glyphs.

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
  // The aux data's records start with their size and type, and end with an
  // empty one. Director lays out text with the ascent, descent and line gap
  // in the metrics record of type 2, not with the bounding box:
  let [ascent, descent, lineGap] = [yMax, -yMin, 0]
  const auxSize = reader.read(3)
  const auxEnd = reader.offset + auxSize
  while (reader.offset < auxEnd) {
    const record = reader.offset
    const size = reader.read(2)
    if (reader.read(2) === 2) {
      reader.offset += 10
      ascent = reader.read(2)
      descent = reader.read(2)
      // Skip their sum and a field we don't know:
      reader.offset += 4
      lineGap = reader.read(2)
    }
    reader.offset = size ? record + size : auxEnd
  }
  const blueCount = reader.read(1)
  reader.offset += blueCount * 2 + 6
  // 4. The characters' set widths and outline glyphs, delta-encoded in PFR1:
  // a flag byte holds two bits each for the code, width, size and offset
  // fields. Offsets continue from the previous glyph unless given:
  const glyphs = new Map()
  const gps = bytes.subarray(glyphsOffset)
  let code = -1
  let size = 0
  let offset = 0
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
    const sizeMode = (flags >> 4) & 0x03
    offset += size
    size = sizeMode === 3 ? reader.read(2) : reader.read(1) + sizeMode * 256
    const offsetMode = flags >> 6
    offset =
      offsetMode === 1
        ? offset + reader.read(1)
        : offsetMode > 1
          ? reader.read(offsetMode)
          : offset
    glyphs.set(code, {
      width: width * resolution / metricsResolution,
      commands: size > 1 ? readOutline(gps, offset, size) : []
    })
  }
  // 5. The bitmap characters of each strike, after the physical font:
  const getBitmaps = strike => {
    const bitmaps = new Map()
    reader.offset = physicalFontOffset + physicalFontSize + strike.offset
    for (let i = 0; i < strike.count; i++) {
      const code = reader.read(strike.codeSize)
      reader.offset += strike.sizeSize
      const offset = reader.read(strike.offsetSize)
      const next = reader.offset
      reader.offset = glyphsOffset + offset
      const advance = glyphs.get(code).width * strike.size / resolution
      bitmaps.set(code, readGlyph(reader, Math.round(advance)))
      reader.offset = next
    }
    return bitmaps
  }
  return {
    unitsPerEm: resolution,
    ascent,
    descent,
    lineGap,
    glyphs,
    strikes: new Map(strikes.map(strike => [strike.size, getBitmaps(strike)]))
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

// An outline glyph, in the font's units with y up: a list of contours, each a
// move followed by lines and cubic curves, closed implicitly. Compound glyphs
// place other glyph programs, scaled in 1/4096 and offset:
function readOutline(gps, offset, size) {
  const reader = createReader(gps.subarray(offset, offset + size))
  const flags = reader.read(1)
  if (flags & 0x80) {
    if (flags & 0x40) {
      for (let count = reader.read(1); count > 0; count--) {
        const size = reader.read(1)
        reader.offset += size + 1
      }
    }
    // Each component's format packs the x and y transforms and how its glyph
    // program is found, as x + 6 * y + 36 * location. Locations count back
    // from the compound glyph, moving the base with each sized one:
    const readTransform = format => {
      const scale = format === 3 || format === 4 ? reader.read(2) / 4096 : 1
      const delta =
        format === 1 || format === 3
          ? reader.readSigned(1)
          : format === 2 || format === 4
            ? reader.readSigned(2)
            : 0
      return value => value * scale + delta
    }
    const commands = []
    let base = offset
    for (let count = flags & 0x3f; count > 0; count--) {
      const format = reader.read(1)
      const transformX = readTransform(format % 6)
      const transformY = readTransform(Math.floor(format / 6) % 6)
      const location = Math.floor(format / 36)
      let componentOffset
      let componentSize
      if (location < 3) {
        componentSize =
          location === 2 ? reader.read(2) : reader.read(1) + location * 256
        base -= componentSize
        componentOffset = base
      } else if (location < 5) {
        const value = reader.read(3)
        componentSize = value >> 15
        componentOffset =
          location === 3 ? base - (value & 0x7fff) : value & 0x7fff
      } else {
        throw new Error(`Unsupported glyph component format: '${format}'.`)
      }
      for (const [type, ...values] of readOutline(
        gps,
        componentOffset,
        componentSize
      )) {
        commands.push([
          type,
          ...values.map((value, i) =>
            i % 2 ? transformY(value) : transformX(value)
          )
        ])
      }
    }
    return commands
  }
  return readSimpleOutline(reader, flags)
}

// Simple glyphs list their control values, the x and y coordinates the
// outline mostly moves between, delta-coded in 8 or 12 bits. The outline
// follows as nibble-coded commands, reading the next nibble or byte, which may
// span two bytes:
function readSimpleOutline(reader, flags) {
  const { bytes } = reader
  let isHalf = false
  const readNibble = () => {
    isHalf = !isHalf
    return isHalf ? bytes[reader.offset] >> 4 : bytes[reader.offset++] & 0x0f
  }
  const readByte = () =>
    isHalf
      ? ((bytes[reader.offset++] & 0x0f) << 4) | (bytes[reader.offset] >> 4)
      : bytes[reader.offset++]
  const readSignedByte = () => toSigned(readByte(), 8)
  // 1. The control values:
  const countMode = flags & 0x03
  let xCount = 0
  let yCount = 0
  if (countMode === 1) {
    const counts = reader.read(1)
    xCount = counts & 0x0f
    yCount = counts >> 4
  } else if (countMode > 1) {
    xCount = reader.read(1)
    yCount = reader.read(1)
  }
  let longFlags = 0
  let longFlagCount = 0
  const readValues = (count, isFirstLong) => {
    const values = []
    let value = 0
    for (let i = 0; i < count; i++) {
      // Without a flag per value, all but the first are 8 bits:
      let isLong = isFirstLong
      if (i > 0) {
        if (flags & 0x40) {
          if (!longFlagCount) {
            longFlags = readNibble()
            longFlagCount = 4
          }
          isLong = longFlags & 1
          longFlags >>= 1
          longFlagCount--
        } else {
          isLong = false
        }
      }
      value += !isLong
        ? readByte()
        : countMode === 3
          ? readSignedByte() * 256 + readByte()
          : isHalf
            ? toSigned(readNibble(), 4) * 256 + readByte()
            : readSignedByte() * 16 + readNibble()
      values.push(value)
    }
    return values
  }
  const xs = readValues(xCount, flags & 0x10)
  const ys = readValues(yCount, flags & 0x20)
  if (isHalf) {
    reader.offset++
    isHalf = false
  }
  if (flags & 0x08) {
    for (let count = reader.read(1); count > 0; count--) {
      const size = reader.read(1)
      reader.offset += size + 1
    }
  }
  // 2. The outline. Coordinates step through the control values, from the
  // pen in a direction, or towards where the pen last moved:
  let x = 0
  let y = 0
  let previousX = 0
  let previousY = 0
  const stepControl = (values, value, previous, direction) => {
    direction ||= Math.sign(value - previous)
    if (values.length && direction) {
      if (direction > 0) {
        const index = values.findIndex(control => control > value)
        if (index >= 0) {
          value = values[Math.min(index + direction - 1, values.length - 1)]
        }
      } else {
        const index = values.findLastIndex(control => control < value)
        if (index >= 0) {
          value = values[Math.max(index + direction + 1, 0)]
        }
      }
    }
    return value
  }
  // Each coordinate is unchanged, a nibble delta, a byte that steps through
  // the control values or moves, or a 12 or 16 bit delta:
  const readCoordinate = (mode, values, value, previous) => {
    if (mode === 1) {
      return value + readNibble() - 8
    } else if (mode === 2) {
      const delta = readSignedByte()
      return delta >= -8 && delta < 8
        ? stepControl(values, value, previous, delta >= 0 ? delta + 1 : delta)
        : value + delta
    } else {
      return value + readLongDelta()
    }
  }
  const readLongDelta = () => {
    const delta = readSignedByte() * 16 + readNibble()
    return delta >= -128 && delta < 128 ? delta * 256 + readByte() : delta
  }
  // Read a point in two bits each for x and y, from the pen, moving it:
  const readPoint = (mode, point) => {
    if (mode & 0x03) {
      point[0] = readCoordinate(mode & 0x03, xs, x, previousX)
    }
    previousX = x
    x = point[0]
    if (mode & 0x0c) {
      point[1] = readCoordinate(mode >> 2, ys, y, previousY)
    }
    previousY = y
    y = point[1]
    return point
  }
  const lineTo = (toX, toY) => {
    previousX = x
    previousY = y
    x = toX
    y = toY
    commands.push(['L', x, y])
  }
  const commands = []
  const end = bytes.length - 1
  while (reader.offset < end || (reader.offset === end && !isHalf)) {
    // The outline starts with a move without its command:
    const command = commands.length > 0 ? readNibble() : 6
    if (command === 0) {
      // A step through the control values, in y with bit 8:
      const step = readNibble()
      const direction = step & 0x04 ? (step & 0x07) - 8 : (step & 0x07) + 1
      if (step & 0x08) {
        lineTo(x, stepControl(ys, y, previousY, direction))
      } else {
        lineTo(stepControl(xs, x, previousX, direction), y)
      }
    } else if (command < 5) {
      // Horizontal and vertical lines, by a byte or a long delta:
      const delta = command < 3 ? readSignedByte() : readLongDelta()
      if (command % 2) {
        lineTo(x + delta, y)
      } else {
        lineTo(x, y + delta)
      }
    } else if (command < 7) {
      readPoint(readNibble(), [x, y])
      commands.push([command === 6 ? 'M' : 'L', x, y])
    } else {
      commands.push(['C', ...readCurve(command)])
    }
  }
  // Curves give the modes of their three points in a nibble each, from tables
  // or bytes. Their points start at the pen, horizontal then vertical, the
  // other way round, or continuing the last move smoothly:
  function readCurve(command) {
    const modes = [
      () => 0x8a2,
      () => 0x2a8,
      () => horizontalCurveModes[readNibble()],
      () => verticalCurveModes[readNibble()],
      () => expandHorizontalCurveModes(readByte()),
      () => readByte() * 4,
      () => curveModes[readNibble()],
      () => expandCurveModes(readByte()),
      () => (readNibble() << 8) + readByte()
    ][command - 7]()
    const isHorizontal = command === 7 || command === 9 || command === 11
    const isVertical = command === 8 || command === 10 || command === 12
    const point1 = readPoint(
      modes & 0x0f,
      isHorizontal || isVertical
        ? [x, y]
        : [2 * x - previousX, 2 * y - previousY]
    )
    const point2 = readPoint(
      (modes >> 4) & 0x0f,
      isHorizontal
        ? [stepControl(xs, x, previousX), y]
        : isVertical
          ? [x, stepControl(ys, y, previousY)]
          : [x, y]
    )
    const point3 = readPoint(
      modes >> 8,
      isHorizontal
        ? [x, stepControl(ys, y, previousY)]
        : isVertical
          ? [stepControl(xs, x, previousX), y]
          : [x, y]
    )
    return [...point1, ...point2, ...point3]
  }
  return commands
}

// The point modes of curves, by the nibble that follows their command:
const horizontalCurveModes = [
  0x451, 0x452, 0x461, 0x462, 0x491, 0x492, 0x4a1, 0x4a2, 0x851, 0x852, 0x861,
  0x862, 0x891, 0x892, 0x8a1, 0x8a2
]
const verticalCurveModes = [
  0x154, 0x158, 0x164, 0x168, 0x194, 0x198, 0x1a4, 0x1a8, 0x254, 0x258, 0x264,
  0x268, 0x294, 0x298, 0x2a4, 0x2a8
]
const curveModes = [
  0xfff, 0x3aa, 0xcaa, 0xaa3, 0xaac, 0xaaa, 0x2aa, 0x8aa, 0xaa2, 0xaa8, 0x0aa,
  0x555, 0x155, 0x455, 0x551, 0x554
]
const pointModes = [1, 2, 4, 5, 6, 8, 9, 10]
const lineModes = [5, 6, 9, 10]

// A byte holds a horizontal curve's modes in 2, 4 and 2 bits:
function expandHorizontalCurveModes(byte) {
  return (byte & 0x03) + 4 * (byte & 0x3c) + 16 * (byte & 0xc0)
}

// A byte picks a curve's three modes from tables, in 3, 2 and 3 bits:
function expandCurveModes(byte) {
  return (
    pointModes[byte & 0x07] +
    16 * lineModes[(byte >> 3) & 0x03] +
    256 * pointModes[byte >> 5]
  )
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
