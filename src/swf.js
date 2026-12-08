import { readText } from './bytes.js'
import { inflate } from './inflate.js'

// A Flash movie's characters and timeline, as far as Director's Flash members
// use them: shapes, fonts, texts, text fields, buttons and nested sprites,
// with the actions of frames and buttons as bytecode. Coordinates are pixels.

const tagCodes = {
  end: 0,
  showFrame: 1,
  defineShape: 2,
  placeObject: 4,
  removeObject: 5,
  setBackgroundColor: 9,
  defineFont: 10,
  defineText: 11,
  doAction: 12,
  defineFontInfo: 13,
  defineBitsLossless: 20,
  defineShape2: 22,
  placeObject2: 26,
  removeObject2: 28,
  defineShape3: 32,
  defineText2: 33,
  defineButton2: 34,
  defineBitsLossless2: 36,
  defineEditText: 37,
  defineSprite: 39,
  frameLabel: 43,
  defineFont2: 48
}

export function readSwf(bytes) {
  const signature = readText(bytes.subarray(0, 3))
  if (signature === 'FWS') {
    const reader = new BitReader(bytes, 8)
    const [left, right, top, bottom] = reader.readRect()
    reader.align()
    const frameRate = reader.readUint16() / 256
    const frameCount = reader.readUint16()
    const movie = {
      rect: [left, top, right, bottom].map(value => value / 20),
      frameRate,
      frameCount,
      background: null,
      characters: new Map()
    }
    movie.frames = readTimeline(reader, bytes.length, movie)
    return movie
  } else {
    throw new Error(`Unsupported Flash movie: '${signature}'.`)
  }
}

// The frames of the movie or of a sprite, each with its label, its display
// list commands and its actions. Definitions go into the movie's characters:
function readTimeline(reader, end, movie) {
  const { characters } = movie
  const frames = []
  let frame = { label: null, commands: [], actions: [] }
  while (reader.offset < end) {
    const header = reader.readUint16()
    const code = header >> 6
    const length = (header & 63) === 63 ? reader.readUint32() : header & 63
    const tagEnd = reader.offset + length
    if (code === tagCodes.end) {
      break
    } else if (code === tagCodes.showFrame) {
      frames.push(frame)
      frame = { label: null, commands: [], actions: [] }
    } else if (code === tagCodes.setBackgroundColor) {
      movie.background = reader.readColor(false)
    } else if (
      code === tagCodes.defineShape ||
      code === tagCodes.defineShape2 ||
      code === tagCodes.defineShape3
    ) {
      const id = reader.readUint16()
      const [left, right, top, bottom] = reader
        .readRect()
        .map(value => value / 20)
      characters.set(id, {
        type: 'shape',
        rect: [left, top, right, bottom],
        ...readShape(reader, {
          hasAlpha: code === tagCodes.defineShape3,
          hasLongCounts: code !== tagCodes.defineShape
        })
      })
    } else if (
      code === tagCodes.defineBitsLossless ||
      code === tagCodes.defineBitsLossless2
    ) {
      const id = reader.readUint16()
      characters.set(
        id,
        readBitmap(
          reader.bytes.subarray(reader.offset, tagEnd),
          code === tagCodes.defineBitsLossless2
        )
      )
    } else if (code === tagCodes.defineFont) {
      const id = reader.readUint16()
      characters.set(id, readFont(reader, tagEnd))
    } else if (code === tagCodes.defineFontInfo) {
      readFontInfo(reader, tagEnd, characters.get(reader.readUint16()))
    } else if (code === tagCodes.defineFont2) {
      const id = reader.readUint16()
      characters.set(id, readFont2(reader))
    } else if (
      code === tagCodes.defineText ||
      code === tagCodes.defineText2
    ) {
      const id = reader.readUint16()
      characters.set(id, readStaticText(reader, code === tagCodes.defineText2))
    } else if (code === tagCodes.defineEditText) {
      const id = reader.readUint16()
      characters.set(id, readEditText(reader))
    } else if (code === tagCodes.defineButton2) {
      const id = reader.readUint16()
      characters.set(id, readButton(reader, tagEnd))
    } else if (code === tagCodes.defineSprite) {
      const id = reader.readUint16()
      const frameCount = reader.readUint16()
      characters.set(id, {
        type: 'sprite',
        frameCount,
        frames: readTimeline(reader, tagEnd, movie)
      })
    } else if (code === tagCodes.placeObject) {
      const id = reader.readUint16()
      const depth = reader.readUint16()
      frame.commands.push({
        type: 'place',
        depth,
        id,
        matrix: reader.readMatrix(),
        colorTransform:
          reader.offset < tagEnd ? reader.readColorTransform(false) : null
      })
    } else if (code === tagCodes.placeObject2) {
      const flags = reader.readUint8()
      const depth = reader.readUint16()
      frame.commands.push({
        type: 'place',
        depth,
        isMove: !!(flags & 0x01),
        id: flags & 0x02 ? reader.readUint16() : null,
        matrix: flags & 0x04 ? reader.readMatrix() : null,
        colorTransform: flags & 0x08 ? reader.readColorTransform(true) : null,
        ratio: flags & 0x10 ? reader.readUint16() : null,
        name: flags & 0x20 ? reader.readString() : null,
        clipDepth: flags & 0x40 ? reader.readUint16() : null
      })
    } else if (code === tagCodes.removeObject) {
      reader.readUint16()
      frame.commands.push({ type: 'remove', depth: reader.readUint16() })
    } else if (code === tagCodes.removeObject2) {
      frame.commands.push({ type: 'remove', depth: reader.readUint16() })
    } else if (code === tagCodes.frameLabel) {
      frame.label = reader.readString()
    } else if (code === tagCodes.doAction) {
      frame.actions.push(reader.bytes.subarray(reader.offset, tagEnd))
    }
    reader.seek(tagEnd)
  }
  return frames
}

// An SVG path for a list of segments, each `[x0, y0, x1, y1]` for lines and
// `[x0, y0, cx, cy, x1, y1]` for quadratic curves:
export function getSegmentsPath(segments) {
  const commands = []
  let last = null
  for (const segment of segments) {
    const [x0, y0] = segment
    if (!last || last[0] !== x0 || last[1] !== y0) {
      commands.push(`M ${x0} ${y0}`)
    }
    const rest = segment.slice(2)
    commands.push(`${rest.length === 2 ? 'L' : 'Q'} ${rest.join(' ')}`)
    last = rest.slice(-2)
  }
  return commands.join(' ')
}

// Flash draws strokes in half pixels, a pixel at least, and rounds widths in
// twips up to the next half pixel from 0.4 past the last:
export function getStrokeWidth(twips) {
  return Math.max(1, Math.floor((twips + 2) / 10) / 2)
}

// Strings in Flash 4 movies are Latin-1, ended by a zero byte:
export function readString(bytes, offset) {
  const end = bytes.indexOf(0, offset)
  return String.fromCharCode(
    ...bytes.subarray(offset, end < 0 ? bytes.length : end)
  )
}

// Whether a point in a shape's pixels lies on its fills or lines:
export function isInsideShape({ fills, lines }, x, y) {
  return (
    fills.some(({ segments }) => isInsideFill(segments, x, y)) ||
    lines.some(({ segments, width }) => isOnLine(segments, width, x, y))
  )
}

// Lossless bitmaps as RGBA pixels, from 8-bit colour tables, 15-bit or 32-bit
// colours, compressed. Rows of the first two are padded to four bytes. Only
// DefineBitsLossless2 has alpha, pre-multiplied in its 32-bit colours:
function readBitmap(bytes, hasAlpha) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const format = bytes[0]
  const width = view.getUint16(1, true)
  const height = view.getUint16(3, true)
  const rgba = new Uint8ClampedArray(width * height * 4)
  const setPixel = (index, red, green, blue, alpha) => {
    const scale = hasAlpha && format === 5 && alpha ? 255 / alpha : 1
    rgba.set(
      [red * scale, green * scale, blue * scale, hasAlpha ? alpha : 255],
      index * 4
    )
  }
  if (format === 3) {
    const colorCount = bytes[5] + 1
    const data = inflate(bytes.subarray(6))
    const colorSize = hasAlpha ? 4 : 3
    const rowSize = (width + 3) & ~3
    const pixels = colorCount * colorSize
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const color = data[pixels + y * rowSize + x] * colorSize
        setPixel(
          y * width + x,
          data[color],
          data[color + 1],
          data[color + 2],
          hasAlpha ? data[color + 3] : 255
        )
      }
    }
  } else if (format === 4 || format === 5) {
    const data = inflate(bytes.subarray(5))
    const rowSize = format === 4 ? (width * 2 + 3) & ~3 : width * 4
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (format === 4) {
          const offset = y * rowSize + x * 2
          const value = (data[offset] << 8) | data[offset + 1]
          setPixel(
            y * width + x,
            ((value >> 10) & 31) * 255 / 31,
            ((value >> 5) & 31) * 255 / 31,
            (value & 31) * 255 / 31,
            255
          )
        } else {
          const offset = y * rowSize + x * 4
          setPixel(
            y * width + x,
            data[offset + 1],
            data[offset + 2],
            data[offset + 3],
            data[offset]
          )
        }
      }
    }
  } else {
    throw new Error(`Unsupported Flash bitmap format: '${format}'.`)
  }
  return { type: 'bitmap', width, height, rgba }
}

// Glyphs have no styles of their own and fill with style 1:
function readShape(reader, { hasAlpha, hasLongCounts, isGlyph = false }) {
  const readFillStyles = () => {
    const count = readStyleCount()
    return Array.from({ length: count }, () => {
      const type = reader.readUint8()
      if (type === 0) {
        return { color: reader.readColor(hasAlpha), segments: [] }
      } else if (type === 0x10 || type === 0x12) {
        return { gradient: readGradient(type), segments: [] }
      } else {
        // Bitmap fills place the bitmap's pixels in the shape's, and repeat it
        // unless they're clipped:
        return {
          bitmap: {
            id: reader.readUint16(),
            matrix: reader.readMatrix(),
            isClipped: !!(type & 1)
          },
          segments: []
        }
      }
    })
  }
  // Gradients span Flash's square from -819.2 to 819.2 pixels, which their
  // matrix places in the shape:
  const readGradient = type => {
    const matrix = reader.readMatrix()
    const count = reader.readUint8() & 15
    return {
      type: type === 0x10 ? 'linear' : 'radial',
      matrix,
      stops: Array.from({ length: count }, () => ({
        ratio: reader.readUint8() / 255,
        color: reader.readColor(hasAlpha)
      }))
    }
  }
  const readLineStyles = () => {
    const count = readStyleCount()
    return Array.from({ length: count }, () => ({
      width: reader.readUint16() / 20,
      color: reader.readColor(hasAlpha),
      segments: []
    }))
  }
  const readStyleCount = () => {
    const count = reader.readUint8()
    return count === 255 && hasLongCounts ? reader.readUint16() : count
  }

  let fillStyles = isGlyph
    ? [{ color: [0, 0, 0], segments: [] }]
    : readFillStyles()
  let lineStyles = isGlyph ? [] : readLineStyles()
  const fills = [...fillStyles]
  const lines = [...lineStyles]
  let fillBits = reader.readBits(4)
  let lineBits = reader.readBits(4)
  let fill0 = null
  let fill1 = null
  let line = null
  let x = 0
  let y = 0
  for (;;) {
    if (reader.readBits(1)) {
      // An edge, straight or curved, with deltas in twips:
      const isStraight = reader.readBits(1)
      const bits = reader.readBits(4) + 2
      let segment
      if (isStraight) {
        const isGeneral = reader.readBits(1)
        const isVertical = !isGeneral && reader.readBits(1)
        const dx = isGeneral || !isVertical ? reader.readSigned(bits) : 0
        const dy = isGeneral || isVertical ? reader.readSigned(bits) : 0
        segment = [x, y, x + dx, y + dy]
      } else {
        const cx = x + reader.readSigned(bits)
        const cy = y + reader.readSigned(bits)
        segment = [
          x,
          y,
          cx,
          cy,
          cx + reader.readSigned(bits),
          cy + reader.readSigned(bits)
        ]
      }
      ;[x, y] = segment.slice(-2)
      // Fill style 0 lies to the left of the edge, so it runs backwards:
      fill0?.segments.push(reverseSegment(segment))
      fill1?.segments.push(segment)
      line?.segments.push(segment)
    } else {
      const flags = reader.readBits(5)
      if (flags) {
        if (flags & 1) {
          const bits = reader.readBits(5)
          x = reader.readSigned(bits)
          y = reader.readSigned(bits)
        }
        if (flags & 2) {
          fill0 = fillStyles[reader.readBits(fillBits) - 1] ?? null
        }
        if (flags & 4) {
          fill1 = fillStyles[reader.readBits(fillBits) - 1] ?? null
        }
        if (flags & 8) {
          line = lineStyles[reader.readBits(lineBits) - 1] ?? null
        }
        if (flags & 16) {
          reader.align()
          fillStyles = readFillStyles()
          lineStyles = readLineStyles()
          fills.push(...fillStyles)
          lines.push(...lineStyles)
          fillBits = reader.readBits(4)
          lineBits = reader.readBits(4)
        }
      } else {
        break
      }
    }
  }
  const toPixels = segment => segment.map(value => value / 20)
  return {
    fills: fills
      .filter(
        ({ color, gradient, bitmap, segments }) => (
          (color || gradient || bitmap) && segments.length
        )
      )
      .map(fill => ({
        ...fill,
        segments: joinLoops(fill.segments).map(toPixels)
      })),
    lines: lines
      .filter(({ color, segments }) => color && segments.length)
      .map(line => ({ ...line, segments: line.segments.map(toPixels) }))
  }
}

// Glyphs are drawn on an em square of 1024 units, read here as pixels of 51.2:
function readGlyphs(reader, offsets, base) {
  return offsets.map(offset => {
    reader.seek(base + offset)
    const [fill] = readShape(reader, { isGlyph: true }).fills
    return fill?.segments ?? []
  })
}

function readFont(reader, end) {
  const base = reader.offset
  const count = reader.readUint16() / 2
  const offsets = [count * 2]
  for (let i = 1; i < count; i++) {
    offsets.push(reader.readUint16())
  }
  const glyphs = readGlyphs(reader, offsets, base)
  reader.seek(end)
  return { type: 'font', name: '', glyphs, codes: [], advances: null }
}

function readFontInfo(reader, end, font) {
  const length = reader.readUint8()
  font.name = String.fromCharCode(
    ...reader.bytes.subarray(reader.offset, reader.offset + length)
  )
  reader.offset += length
  const flags = reader.readUint8()
  const isWide = !!(flags & 0x01)
  font.isBold = !!(flags & 0x02)
  font.isItalic = !!(flags & 0x04)
  font.codes = font.glyphs.map(() =>
    isWide ? reader.readUint16() : reader.readUint8()
  )
}

function readFont2(reader) {
  const flags = reader.readUint8()
  const hasLayout = !!(flags & 0x80)
  const hasWideOffsets = !!(flags & 0x08)
  const hasWideCodes = !!(flags & 0x04)
  reader.readUint8()
  const length = reader.readUint8()
  const name = String.fromCharCode(
    ...reader.bytes.subarray(reader.offset, reader.offset + length)
  )
  reader.offset += length
  const count = reader.readUint16()
  const base = reader.offset
  const readOffset = () =>
    hasWideOffsets ? reader.readUint32() : reader.readUint16()
  const offsets = Array.from({ length: count }, readOffset)
  const codeTableOffset = readOffset()
  const glyphs = readGlyphs(reader, offsets, base)
  reader.seek(base + codeTableOffset)
  const codes = glyphs.map(() =>
    hasWideCodes ? reader.readUint16() : reader.readUint8()
  )
  const font = {
    type: 'font',
    name,
    isBold: !!(flags & 0x01),
    isItalic: !!(flags & 0x02),
    glyphs,
    codes,
    advances: null
  }
  if (hasLayout) {
    font.ascent = reader.readUint16() / 20
    font.descent = reader.readUint16() / 20
    font.leading = reader.readInt16() / 20
    font.advances = glyphs.map(() => reader.readInt16() / 20)
  }
  return font
}

function readStaticText(reader, hasAlpha) {
  const rect = reader.readRect().map(value => value / 20)
  const matrix = reader.readMatrix()
  const glyphBits = reader.readUint8()
  const advanceBits = reader.readUint8()
  const records = []
  let style = { fontId: null, color: [0, 0, 0], height: 12, x: 0, y: 0 }
  for (;;) {
    const flags = reader.readUint8()
    if (flags) {
      style = { ...style }
      if (flags & 0x08) {
        style.fontId = reader.readUint16()
      }
      if (flags & 0x04) {
        style.color = reader.readColor(hasAlpha)
      }
      if (flags & 0x01) {
        style.x = reader.readInt16() / 20
      }
      if (flags & 0x02) {
        style.y = reader.readInt16() / 20
      }
      if (flags & 0x08) {
        style.height = reader.readUint16() / 20
      }
      const count = reader.readUint8()
      const glyphs = Array.from({ length: count }, () => ({
        index: reader.readBits(glyphBits),
        advance: reader.readSigned(advanceBits) / 20
      }))
      reader.align()
      records.push({ ...style, glyphs })
      // Records without an x offset go on where the last one ended:
      style.x += glyphs.reduce((sum, { advance }) => sum + advance, 0)
    } else {
      break
    }
  }
  const [left, right, top, bottom] = rect
  return { type: 'text', rect: [left, top, right, bottom], matrix, records }
}

function readEditText(reader) {
  const [left, right, top, bottom] = reader.readRect().map(value => value / 20)
  const flags = reader.readUint8()
  const moreFlags = reader.readUint8()
  const text = {
    type: 'editText',
    rect: [left, top, right, bottom],
    isWordWrap: !!(flags & 0x40),
    isMultiline: !!(flags & 0x20),
    isPassword: !!(flags & 0x10),
    isReadOnly: !!(flags & 0x08),
    isSelectable: !(moreFlags & 0x10),
    hasBorder: !!(moreFlags & 0x08),
    isHtml: !!(moreFlags & 0x02),
    usesOutlines: !!(moreFlags & 0x01),
    fontId: null,
    height: 12,
    color: [0, 0, 0, 1],
    maxLength: null,
    align: 'left',
    leftMargin: 0,
    rightMargin: 0,
    indent: 0,
    leading: 0
  }
  if (flags & 0x01) {
    text.fontId = reader.readUint16()
    text.height = reader.readUint16() / 20
  }
  if (flags & 0x04) {
    const [red, green, blue, alpha] = reader.readColor(true)
    text.color = [red, green, blue, alpha]
  }
  if (flags & 0x02) {
    text.maxLength = reader.readUint16()
  }
  if (moreFlags & 0x20) {
    text.align = ['left', 'right', 'center', 'justify'][reader.readUint8()]
    text.leftMargin = reader.readUint16() / 20
    text.rightMargin = reader.readUint16() / 20
    text.indent = reader.readUint16() / 20
    text.leading = reader.readInt16() / 20
  }
  text.variable = reader.readString()
  text.text = flags & 0x80 ? reader.readString() : ''
  return text
}

// Button records say in which states (up, over, down, hit area) they show.
// Each action has its conditions as bits, and a key code for key presses:
function readButton(reader, end) {
  const isMenu = !!(reader.readUint8() & 0x01)
  const actionStart = reader.offset
  const actionOffset = reader.readUint16()
  const records = []
  for (;;) {
    const flags = reader.readUint8()
    if (flags) {
      records.push({
        states: {
          up: !!(flags & 0x01),
          over: !!(flags & 0x02),
          down: !!(flags & 0x04),
          hit: !!(flags & 0x08)
        },
        id: reader.readUint16(),
        depth: reader.readUint16(),
        matrix: reader.readMatrix(),
        colorTransform: reader.readColorTransform(true)
      })
    } else {
      break
    }
  }
  const actions = []
  if (actionOffset) {
    let offset = actionStart + actionOffset
    for (;;) {
      reader.seek(offset)
      const size = reader.readUint16()
      const conditions = reader.readUint16()
      actions.push({
        conditions: conditions & 0x01ff,
        keyCode: conditions >> 9,
        bytes: reader.bytes.subarray(reader.offset, size ? offset + size : end)
      })
      if (size) {
        offset += size
      } else {
        break
      }
    }
  }
  return { type: 'button', isMenu, records, actions }
}

// Fill edges come in any order; chain them into closed loops, end to start:
function joinLoops(segments) {
  const remaining = [...segments]
  const result = []
  while (remaining.length) {
    let segment = remaining.shift()
    const [startX, startY] = segment
    result.push(segment)
    for (;;) {
      const [endX, endY] = segment.slice(-2)
      if (endX === startX && endY === startY) {
        break
      }
      const index = remaining.findIndex(
        ([x0, y0]) => x0 === endX && y0 === endY
      )
      if (index === -1) {
        break
      }
      segment = remaining.splice(index, 1)[0]
      result.push(segment)
    }
  }
  return result
}

function reverseSegment(segment) {
  return segment.length === 4
    ? [segment[2], segment[3], segment[0], segment[1]]
    : [segment[4], segment[5], segment[2], segment[3], segment[0], segment[1]]
}

// Even-odd crossings of a ray to the right, with curves cut into lines:
function isInsideFill(segments, x, y) {
  let isInside = false
  for (const [x0, y0, x1, y1] of flatten(segments)) {
    if (y0 > y !== y1 > y && x < x0 + (y - y0) * (x1 - x0) / (y1 - y0)) {
      isInside = !isInside
    }
  }
  return isInside
}

function isOnLine(segments, width, x, y) {
  const reach = Math.max(width, 1) / 2
  return flatten(segments).some(([x0, y0, x1, y1]) => {
    const dx = x1 - x0
    const dy = y1 - y0
    const length = dx * dx + dy * dy
    const t = length
      ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / length))
      : 0
    return Math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= reach
  })
}

function flatten(segments) {
  return segments.flatMap(segment => {
    if (segment.length === 4) {
      return [segment]
    } else {
      const [x0, y0, cx, cy, x1, y1] = segment
      const steps = 8
      const getPoint = t => [
        (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t ** 2 * x1,
        (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t ** 2 * y1
      ]
      return Array.from({ length: steps }, (_, i) => [
        ...getPoint(i / steps),
        ...getPoint((i + 1) / steps)
      ])
    }
  })
}

class BitReader {
  constructor(bytes, offset) {
    this.bytes = bytes
    this.offset = offset
    this.bit = 0
  }

  seek(offset) {
    this.offset = offset
    this.bit = 0
  }

  align() {
    if (this.bit) {
      this.offset++
      this.bit = 0
    }
  }

  readBits(count) {
    let value = 0
    for (let i = 0; i < count; i++) {
      value = value * 2 + ((this.bytes[this.offset] >> (7 - this.bit)) & 1)
      if (++this.bit === 8) {
        this.bit = 0
        this.offset++
      }
    }
    return value
  }

  readSigned(count) {
    const value = this.readBits(count)
    return count && value >= 2 ** (count - 1) ? value - 2 ** count : value
  }

  readUint8() {
    this.align()
    return this.bytes[this.offset++]
  }

  readUint16() {
    return this.readUint8() | (this.readUint8() << 8)
  }

  readInt16() {
    const value = this.readUint16()
    return value >= 0x8000 ? value - 0x10000 : value
  }

  readUint32() {
    return (this.readUint16() | (this.readUint16() << 16)) >>> 0
  }

  readString() {
    this.align()
    const string = readString(this.bytes, this.offset)
    this.offset += string.length + 1
    return string
  }

  readColor(hasAlpha) {
    const color = [this.readUint8(), this.readUint8(), this.readUint8()]
    return [...color, hasAlpha ? this.readUint8() / 255 : 1]
  }

  readRect() {
    this.align()
    const bits = this.readBits(5)
    return [0, 1, 2, 3].map(() => this.readSigned(bits))
  }

  // As [a, b, c, d, e, f] in SVG's order, translated in pixels:
  readMatrix() {
    this.align()
    const readPair = () => {
      const bits = this.readBits(5)
      return [this.readSigned(bits) / 65536, this.readSigned(bits) / 65536]
    }
    const [scaleX, scaleY] = this.readBits(1) ? readPair() : [1, 1]
    const [skew0, skew1] = this.readBits(1) ? readPair() : [0, 0]
    const bits = this.readBits(5)
    const translateX = this.readSigned(bits) / 20
    const translateY = this.readSigned(bits) / 20
    this.align()
    return [scaleX, skew0, skew1, scaleY, translateX, translateY]
  }

  // Colour transforms multiply, then add, per channel of [r, g, b, a]:
  readColorTransform(hasAlpha) {
    this.align()
    const hasAdd = this.readBits(1)
    const hasMultiply = this.readBits(1)
    const bits = this.readBits(4)
    const readValues = () => [
      this.readSigned(bits),
      this.readSigned(bits),
      this.readSigned(bits),
      hasAlpha ? this.readSigned(bits) : null
    ]
    const multiply = hasMultiply
      ? readValues().map(value => (value ?? 256) / 256)
      : [1, 1, 1, 1]
    const add = hasAdd
      ? readValues().map(value => value ?? 0)
      : [0, 0, 0, 0]
    this.align()
    return { multiply, add }
  }
}
