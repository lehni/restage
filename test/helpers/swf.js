import { deflateSync } from 'node:zlib'

// A Flash 4 movie of 20 × 10 pixels on white: a red rectangle from (2, 2) to
// (18, 8) with a black outline of one pixel, placed at depth 1:
export const rectangleSwf = new Uint8Array(
  Buffer.from(
    '46575304590000008000000c8000000640000c01004302ffffffb10001008000000c80000006400100ff00000114000000001136000500051fd01400000fa000000f1f7fb000003e80007fc400860606010001000040000000',
    'hex'
  )
)

// Flash 5 movies written for the tests, of a size in pixels and frames of
// tags, which the functions below make. Rects are [left, top, right, bottom]
// in pixels:
function createSwf([width, height], frames) {
  const writer = new BitWriter()
  writer.writeRect([0, 0, width, height])
  const body = [
    ...writer.bytes,
    ...getUint16(12 * 256),
    ...getUint16(frames.length),
    // On white:
    ...createTag(9, [255, 255, 255]),
    ...getFrames(frames)
  ]
  return new Uint8Array([
    ...getBytes('FWS'),
    5,
    ...getUint32(8 + body.length),
    ...body
  ])
}

// A rectangle with a fill style, which the functions below make:
function defineShape(id, rect, fill) {
  const writer = new BitWriter()
  writer.writeRect(rect)
  // One fill style, no line styles, and one bit for each style index:
  writer.writeBytes([1, ...fill, 0, 0x10])
  writeRectPath(
    writer,
    rect.map(value => value * 20)
  )
  return createTag(2, [...getUint16(id), ...writer.bytes])
}

function solidFill(color) {
  return [0, ...color]
}

// A bitmap, clipped to the shape and scaled from its top left:
function bitmapFill(id, [left, top], scale) {
  const writer = new BitWriter()
  writer.writeMatrix([scale * 20, 0, 0, scale * 20, left, top])
  return [0x41, ...getUint16(id), ...writer.bytes]
}

// A gradient from left to right across a width, through colours at ratios
// from 0 to 255. Gradients span 1638.4 pixels before their matrix:
function linearFill([left, top], width, stops) {
  const writer = new BitWriter()
  const scale = width / 1638.4
  writer.writeMatrix([scale, 0, 0, scale, left + width / 2, top])
  return [
    0x10,
    ...writer.bytes,
    stops.length,
    ...stops.flatMap(([ratio, color]) => [ratio, ...color])
  ]
}

// Moves to the top left of a rect in twips with fill style 1, then draws its
// four sides and ends the shape:
function writeRectPath(writer, [left, top, right, bottom]) {
  const moveBits = Math.max(getSignedBits(left), getSignedBits(top))
  writer.writeBits(0b000101, 6)
  writer.writeBits(moveBits, 5)
  writer.writeSigned(left, moveBits)
  writer.writeSigned(top, moveBits)
  writer.writeBits(1, 1)
  for (const [dx, dy] of [
    [right - left, 0],
    [0, bottom - top],
    [left - right, 0],
    [0, top - bottom]
  ]) {
    // Straight edges, as vertical or horizontal lines:
    const value = dx || dy
    const bits = getSignedBits(value)
    writer.writeBits(0b11, 2)
    writer.writeBits(bits - 2, 4)
    writer.writeBits(0, 1)
    writer.writeBits(dx ? 0 : 1, 1)
    writer.writeSigned(value, bits)
  }
  writer.writeBits(0, 6)
}

// A bitmap of 32-bit pixels, given as rows of [red, green, blue]:
function defineBitmap(id, rows) {
  const pixels = rows.flat().flatMap(color => [255, ...color])
  // Flash players only read bitmaps from tags with long headers:
  return createTag(
    20,
    [
      ...getUint16(id),
      5,
      ...getUint16(rows[0].length),
      ...getUint16(rows.length),
      ...deflateSync(Buffer.from(pixels))
    ],
    true
  )
}

// A device font, without glyphs of its own:
function defineFont(id, name) {
  return createTag(48, [
    ...getUint16(id),
    0,
    0,
    name.length,
    ...getBytes(name),
    ...getUint16(0),
    ...getUint16(2)
  ])
}

// A font with glyphs of its own, each a square that fills its advance of
// 512 of the font's 1024 units, for the characters given:
function defineOutlineFont(id, name, characters) {
  const glyphs = [...characters].map(() => {
    const writer = new BitWriter()
    // One bit for the fill style, none for lines:
    writer.writeBytes([0x10])
    writeRectPath(writer, [0, -512, 512, 0])
    return writer.bytes
  })
  const offsets = []
  let offset = (glyphs.length + 1) * 2
  for (const glyph of glyphs) {
    offsets.push(offset)
    offset += glyph.length
  }
  const writer = new BitWriter()
  writer.writeRect([0, -512 / 20, 512 / 20, 0])
  return createTag(48, [
    ...getUint16(id),
    // Its layout, and Latin codes:
    0x80,
    0,
    name.length,
    ...getBytes(name),
    ...getUint16(glyphs.length),
    ...offsets.flatMap(getUint16),
    ...getUint16(offset),
    ...glyphs.flat(),
    ...getBytes(characters),
    // Ascent, descent and leading, the advances, their bounds, no kerning:
    ...getUint16(1024),
    ...getUint16(0),
    ...getUint16(0),
    ...[...characters].flatMap(() => getUint16(512)),
    ...[...characters].flatMap(() => writer.bytes),
    ...getUint16(0)
  ])
}

// An input field that shows a variable, in a font at 12 pixels, and in its
// glyphs if it has them:
function defineEditText(id, rect, variable, fontId, { usesOutlines } = {}) {
  const writer = new BitWriter()
  writer.writeRect(rect)
  return createTag(37, [
    ...getUint16(id),
    ...writer.bytes,
    0x01,
    usesOutlines ? 0x01 : 0,
    ...getUint16(fontId),
    ...getUint16(12 * 20),
    ...getString(variable)
  ])
}

// A button that shows a shape in all its states, with actions that run on
// the conditions given as Flash's bits, or on a key:
function defineButton(id, shapeId, actions) {
  const record = [0x0f, ...getUint16(shapeId), ...getUint16(1), 0, 0]
  const conditions = actions.map(
    ({ conditions = 0, keyCode = 0, bytes }, index) => {
      const condition = [...getUint16(conditions | (keyCode << 9)), ...bytes, 0]
      const size = index < actions.length - 1 ? condition.length + 2 : 0
      return [...getUint16(size), ...condition]
    }
  )
  return createTag(34, [
    ...getUint16(id),
    0,
    ...getUint16(2 + record.length + 1),
    ...record,
    0,
    ...conditions.flat()
  ])
}

// A clip with frames of its own:
function defineSprite(id, frames) {
  return createTag(39, [
    ...getUint16(id),
    ...getUint16(frames.length),
    ...getFrames(frames)
  ])
}

// Places a character at a depth, where it was drawn, and with a name:
function placeObject(depth, id, name) {
  return createTag(26, [
    name ? 0x26 : 0x06,
    ...getUint16(depth),
    ...getUint16(id),
    // The identity matrix:
    0,
    ...(name ? getString(name) : [])
  ])
}

function doAction(bytes) {
  return createTag(12, [...bytes, 0])
}

// Actions, to be joined into the bytes of buttons and frames:
function push(string) {
  return [0x96, ...getUint16(string.length + 2), 0, ...getString(string)]
}

function setVariable() {
  return [0x1d]
}

function getUrl(url, target = '') {
  const strings = [...getString(url), ...getString(target)]
  return [0x83, ...getUint16(strings.length), ...strings]
}

function stop() {
  return [0x07]
}

function getFrames(frames) {
  return [...frames.flatMap(tags => [...tags.flat(), ...createTag(1)]), 0, 0]
}

function createTag(code, data = [], isLong = data.length >= 63) {
  return !isLong
    ? [...getUint16((code << 6) | data.length), ...data]
    : [...getUint16((code << 6) | 63), ...getUint32(data.length), ...data]
}

function getUint16(value) {
  return [value & 0xff, (value >> 8) & 0xff]
}

function getUint32(value) {
  return [...getUint16(value & 0xffff), ...getUint16(value >>> 16)]
}

function getBytes(string) {
  return [...string].map(char => char.charCodeAt(0))
}

function getString(string) {
  return [...getBytes(string), 0]
}

// The bits a signed value needs, with its sign:
function getSignedBits(value) {
  return Math.max(2, Math.abs(value).toString(2).length + 1)
}

class BitWriter {
  bytes = []
  bit = 0

  writeBits(value, count) {
    for (let i = count - 1; i >= 0; i--) {
      if (this.bit === 0) {
        this.bytes.push(0)
      }
      this.bytes[this.bytes.length - 1] |= ((value >> i) & 1) << (7 - this.bit)
      this.bit = (this.bit + 1) % 8
    }
  }

  writeSigned(value, count) {
    this.writeBits(value & ((1 << count) - 1), count)
  }

  // Matrices hold their scale and skew as 16.16 fixed values, and their
  // translation in twips:
  writeMatrix([a, b, c, d, x, y]) {
    const writeValues = (values, getValue) => {
      const fixed = values.map(getValue)
      const bits = Math.max(...fixed.map(getSignedBits))
      this.writeBits(bits, 5)
      for (const value of fixed) {
        this.writeSigned(value, bits)
      }
    }
    const toFixed = value => Math.round(value * 65536)
    const hasScale = a !== 1 || d !== 1
    const hasSkew = b !== 0 || c !== 0
    this.writeBits(hasScale ? 1 : 0, 1)
    if (hasScale) {
      writeValues([a, d], toFixed)
    }
    this.writeBits(hasSkew ? 1 : 0, 1)
    if (hasSkew) {
      writeValues([b, c], toFixed)
    }
    writeValues([x, y], value => Math.round(value * 20))
    this.bit = 0
  }

  // Rects are written as left, right, top and bottom, in twips:
  writeRect([left, top, right, bottom]) {
    const values = [left, right, top, bottom].map(value => value * 20)
    const bits = Math.max(...values.map(getSignedBits))
    this.writeBits(bits, 5)
    for (const value of values) {
      this.writeSigned(value, bits)
    }
    this.bit = 0
  }

  writeBytes(bytes) {
    this.bit = 0
    this.bytes.push(...bytes)
  }
}

// A Flash 5 form of 100 × 60 pixels in 3 frames, stopped on the first: a clip
// named picker with a red button from (10, 20) to (30, 40) that sets its r, g
// and b to red on release, an input field for the variable message from
// (40, 30) to (90, 50), and a button that sends it on Enter:
const setRed = ['r', '255', 'g', '0', 'b', '0'].flatMap((value, index) =>
  index % 2 ? [...push(value), ...setVariable()] : push(value)
)
export const formSwf = createSwf(
  [100, 60],
  [
    [
      defineShape(1, [10, 20, 30, 40], solidFill([255, 0, 0])),
      defineButton(2, 1, [{ conditions: 0x08, bytes: setRed }]),
      defineSprite(3, [[placeObject(1, 2)]]),
      placeObject(1, 3, 'picker'),
      defineFont(4, '_sans'),
      defineEditText(5, [40, 30, 90, 50], 'message', 4),
      placeObject(2, 5),
      defineShape(6, [0, 50, 10, 60], solidFill([0, 0, 255])),
      defineButton(7, 6, [{ keyCode: 13, bytes: getUrl('lingo:send()') }]),
      placeObject(3, 7),
      doAction(stop())
    ],
    [],
    []
  ]
)

// A Flash 5 movie of 100 × 60 pixels in 3 frames, with media of each kind:
// a bitmap of 2 × 2 pixels that fills a shape from (0, 0) to (20, 20),
// scaled by 10, a gradient from red to blue from (20, 0) to (60, 20), and a
// field for the variable output from (0, 30) to (100, 50), in a font with the
// glyphs of 'a' and 'b'. Its frames set output to 'a', 'b' and 'ab':
const setOutput = value =>
  doAction([...push('output'), ...push(value), ...setVariable()])
export const mediaSwf = createSwf(
  [100, 60],
  [
    [
      defineBitmap(1, [
        [[255, 0, 0], [0, 255, 0]],
        [[0, 0, 255], [0, 0, 0]]
      ]),
      defineShape(2, [0, 0, 20, 20], bitmapFill(1, [0, 0], 10)),
      placeObject(1, 2),
      defineShape(
        3,
        [20, 0, 60, 20],
        linearFill([20, 0], 40, [
          [0, [255, 0, 0]],
          [255, [0, 0, 255]]
        ])
      ),
      placeObject(2, 3),
      defineOutlineFont(4, 'squares', 'ab'),
      defineEditText(5, [0, 30, 100, 50], 'output', 4, { usesOutlines: true }),
      placeObject(3, 5),
      setOutput('a')
    ],
    [setOutput('b')],
    [setOutput('ab'), doAction(stop())]
  ]
)
