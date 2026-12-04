// The shapes a Flash movie shows on its first frame, as paths in pixels with
// their solid fills and lines. Enough for Flash members that are drawings;
// text, buttons, bitmaps, gradients and ActionScript are not drawn.

const tagCodes = {
  end: 0,
  showFrame: 1,
  defineShape: 2,
  placeObject: 4,
  setBackgroundColor: 9,
  defineShape2: 22,
  placeObject2: 26,
  defineShape3: 32
}

export function readSwf(bytes) {
  const signature = String.fromCharCode(...bytes.subarray(0, 3))
  if (signature === 'FWS') {
    const reader = new BitReader(bytes, 8)
    const [left, right, top, bottom] = reader.readRect()
    reader.align()
    // Frame rate and count:
    reader.offset += 4
    const shapesById = new Map()
    const placed = new Map()
    let background = null
    let isFirstFrame = true
    while (isFirstFrame && reader.offset < bytes.length) {
      const header = reader.readUint16()
      const code = header >> 6
      const length = (header & 63) === 63 ? reader.readUint32() : header & 63
      const end = reader.offset + length
      if (code === tagCodes.end || code === tagCodes.showFrame) {
        isFirstFrame = false
      } else if (code === tagCodes.setBackgroundColor) {
        background = reader.readColor(false)
      } else if (
        code === tagCodes.defineShape ||
        code === tagCodes.defineShape2 ||
        code === tagCodes.defineShape3
      ) {
        const id = reader.readUint16()
        reader.readRect()
        shapesById.set(id, readShape(reader, code))
      } else if (code === tagCodes.placeObject) {
        const id = reader.readUint16()
        const depth = reader.readUint16()
        placed.set(depth, { id, matrix: reader.readMatrix() })
      } else if (code === tagCodes.placeObject2) {
        const flags = reader.readUint8()
        const depth = reader.readUint16()
        const previous = placed.get(depth)
        const id = flags & 2 ? reader.readUint16() : previous?.id
        const matrix = flags & 4 ? reader.readMatrix() : previous?.matrix
        placed.set(depth, { id, matrix })
      }
      reader.seek(end)
    }
    const shapes = [...placed]
      .sort(([depth1], [depth2]) => depth1 - depth2)
      .filter(([, { id }]) => shapesById.has(id))
      .map(([, { id, matrix }]) => transformShape(shapesById.get(id), matrix))
    return {
      rect: [left, top, right, bottom].map(value => value / 20),
      background,
      shapes
    }
  } else {
    throw new Error(`Unsupported Flash movie: '${signature}'.`)
  }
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

// Whether a point in pixels lies on any of the shapes' fills or lines:
export function isInsideShapes(shapes, x, y) {
  return shapes.some(
    ({ fills, lines }) => (
      fills.some(({ segments }) => isInsideFill(segments, x, y)) ||
      lines.some(({ segments, width }) => isOnLine(segments, width, x, y))
    )
  )
}

function readShape(reader, code) {
  const hasAlpha = code === tagCodes.defineShape3
  const readFillStyles = () => {
    const count = readStyleCount()
    return Array.from({ length: count }, () => {
      const type = reader.readUint8()
      if (type === 0) {
        return { color: reader.readColor(hasAlpha), segments: [] }
      } else {
        skipFill(reader, type, hasAlpha)
        return { color: null, segments: [] }
      }
    })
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
    return count === 255 && code !== tagCodes.defineShape
      ? reader.readUint16()
      : count
  }

  let fillStyles = readFillStyles()
  let lineStyles = readLineStyles()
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
  return {
    fills: fills
      .filter(({ color, segments }) => color && segments.length)
      .map(({ color, segments }) => ({ color, segments: joinLoops(segments) })),
    lines: lines.filter(({ color, segments }) => color && segments.length)
  }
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

// Apply the placement matrix and turn twips into pixels:
function transformShape({ fills, lines }, matrix) {
  const { scaleX, scaleY, skew0, skew1, translateX, translateY } = matrix
  const transform = segment =>
    segment.map((value, index) => {
      const isX = index % 2 === 0
      const [x, y] = isX
        ? [value, segment[index + 1]]
        : [segment[index - 1], value]
      return (
        (
          isX
            ? x * scaleX + y * skew1 + translateX
            : x * skew0 + y * scaleY + translateY
        ) /
        20
      )
    })
  return {
    fills: fills.map(fill => ({
      ...fill,
      segments: fill.segments.map(transform)
    })),
    lines: lines.map(line => ({
      ...line,
      width: line.width * Math.hypot(scaleX, skew0),
      segments: line.segments.map(transform)
    }))
  }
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

function skipFill(reader, type, hasAlpha) {
  if (type === 0x10 || type === 0x12) {
    reader.readMatrix()
    const count = reader.readUint8()
    reader.offset += count * (hasAlpha ? 5 : 4)
  } else {
    // Bitmap fills: an id and a matrix:
    reader.offset += 2
    reader.readMatrix()
  }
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

  readUint32() {
    return (this.readUint16() | (this.readUint16() << 16)) >>> 0
  }

  readColor(hasAlpha) {
    const color = [this.readUint8(), this.readUint8(), this.readUint8()]
    return hasAlpha ? [...color, this.readUint8() / 255] : color
  }

  readRect() {
    this.align()
    const bits = this.readBits(5)
    return [0, 1, 2, 3].map(() => this.readSigned(bits))
  }

  readMatrix() {
    this.align()
    const readPair = () => {
      const bits = this.readBits(5)
      return [this.readSigned(bits) / 65536, this.readSigned(bits) / 65536]
    }
    const [scaleX, scaleY] = this.readBits(1) ? readPair() : [1, 1]
    const [skew0, skew1] = this.readBits(1) ? readPair() : [0, 0]
    const bits = this.readBits(5)
    const translateX = this.readSigned(bits)
    const translateY = this.readSigned(bits)
    this.align()
    return { scaleX, scaleY, skew0, skew1, translateX, translateY }
  }
}
