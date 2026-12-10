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
// 512 of the font's 1024 units, for the characters given. Flash looks them up
// by their codes in order:
function defineOutlineFont(id, name, string) {
  const characters = [...string].sort().join('')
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

// A field that shows a variable, in a font at 12 pixels, and in its glyphs if
// it has them. Fields take input unless they're read-only:
function defineEditText(
  id,
  rect,
  variable,
  fontId,
  { usesOutlines, isReadOnly } = {}
) {
  const writer = new BitWriter()
  writer.writeRect(rect)
  return createTag(37, [
    ...getUint16(id),
    ...writer.bytes,
    isReadOnly ? 0x09 : 0x01,
    usesOutlines ? 0x01 : 0,
    ...getUint16(fontId),
    ...getUint16(12 * 20),
    ...getString(variable)
  ])
}

// A button that shows characters in the states given for each, as
// [id, 'up over down hit'], with actions that run on the conditions given as
// Flash's bits, or on a key:
function defineButton(id, records, actions) {
  const stateBits = { up: 0x01, over: 0x02, down: 0x04, hit: 0x08 }
  const bytes = records.flatMap(([id, states], index) => [
    states.split(' ').reduce((bits, state) => bits | stateBits[state], 0),
    ...getUint16(id),
    ...getUint16(index + 1),
    // The identity matrix and colour transform:
    0,
    0
  ])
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
    // Where the actions start, if there are any:
    ...getUint16(actions.length ? 2 + bytes.length + 1 : 0),
    ...bytes,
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

// Places a character at a depth, with a name, a matrix that moves it by
// [x, y] pixels, a colour transform that adds [red, green, blue, alpha] to it,
// and the depth up to which it masks the items above it:
function placeObject(depth, id, { name, offset, add, clipDepth } = {}) {
  return createTag(26, [
    0x06 | (add ? 0x08 : 0) | (name ? 0x20 : 0) | (clipDepth ? 0x40 : 0),
    ...getUint16(depth),
    ...getUint16(id),
    ...getMatrix(offset),
    ...(add ? getColorTransform(add) : []),
    ...(name ? getString(name) : []),
    ...(clipDepth ? getUint16(clipDepth) : [])
  ])
}

// Moves the item at a depth, changing its character or colour transform:
function moveObject(depth, { id, add }) {
  return createTag(26, [
    0x01 | (id ? 0x02 : 0) | (add ? 0x08 : 0),
    ...getUint16(depth),
    ...(id ? getUint16(id) : []),
    ...(add ? getColorTransform(add) : [])
  ])
}

function removeObject(depth) {
  return createTag(28, getUint16(depth))
}

function frameLabel(label) {
  return createTag(43, getString(label))
}

function doAction(...actions) {
  return createTag(12, [...actions.flat(), 0])
}

// Actions, to be joined into the bytes of buttons and frames:
function push(...values) {
  const bytes = values.flatMap(value =>
    typeof value === 'number'
      ? [1, ...new Uint8Array(new Float32Array([value]).buffer)]
      : [0, ...getString(value)]
  )
  return [0x96, ...getUint16(bytes.length), ...bytes]
}

function play() {
  return [0x06]
}

function stop() {
  return [0x07]
}

function subtract() {
  return [0x0b]
}

function getVariable() {
  return [0x1c]
}

function setVariable() {
  return [0x1d]
}

function setVariables(variables) {
  return Object.entries(variables).flatMap(([name, value]) => [
    ...push(name, value),
    ...setVariable()
  ])
}

function concat() {
  return [0x21]
}

// Properties by Flash's index, as _x is 0 and _y 1:
function getProperty() {
  return [0x22]
}

function setProperty() {
  return [0x23]
}

function startDrag() {
  return [0x27]
}

function stopDrag() {
  return [0x28]
}

// Frames count from 0:
function gotoFrame(frame) {
  return [0x81, ...getUint16(2), ...getUint16(frame)]
}

function getUrl(url, target = '') {
  const strings = [...getString(url), ...getString(target)]
  return [0x83, ...getUint16(strings.length), ...strings]
}

function setTarget(path) {
  return [0x8b, ...getUint16(path.length + 1), ...getString(path)]
}

function gotoLabel(label) {
  return [0x8c, ...getUint16(label.length + 1), ...getString(label)]
}

// Loads the movie at the URL into the clip, both from the stack:
function loadMovie() {
  return [0x9a, ...getUint16(1), 0x40]
}

function call() {
  return [0x9e, ...getUint16(0)]
}

// A matrix that moves by [x, y] pixels:
function getMatrix(offset = [0, 0]) {
  const writer = new BitWriter()
  writer.writeMatrix([1, 0, 0, 1, ...offset])
  return writer.bytes
}

// A colour transform that adds [red, green, blue, alpha]:
function getColorTransform(add) {
  const writer = new BitWriter()
  const bits = Math.max(...add.map(getSignedBits))
  writer.writeBits(0b10, 2)
  writer.writeBits(bits, 4)
  for (const value of add) {
    writer.writeSigned(value, bits)
  }
  return writer.bytes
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

// The conditions of button actions, as Flash's bits:
const press = 0x04
const release = 0x08
const releaseOutside = 0x40
const allStates = 'up over down hit'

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
export const formSwf = createSwf(
  [100, 60],
  [
    [
      defineShape(1, [10, 20, 30, 40], solidFill([255, 0, 0])),
      defineButton(
        2,
        [[1, 'up over down hit']],
        [
          {
            conditions: release,
            bytes: setVariables({ r: '255', g: '0', b: '0' })
          }
        ]
      ),
      defineSprite(3, [[placeObject(1, 2)]]),
      placeObject(1, 3, { name: 'picker' }),
      defineFont(4, '_sans'),
      defineEditText(5, [40, 30, 90, 50], 'message', 4),
      placeObject(2, 5),
      defineShape(6, [0, 50, 10, 60], solidFill([0, 0, 255])),
      defineButton(
        7,
        [[6, 'up over down hit']],
        [
          { keyCode: 13, bytes: getUrl('lingo:send()') }
        ]
      ),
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
const setOutput = value => doAction(setVariables({ output: value }))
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

// A Flash 5 console of 100 × 20 pixels in 5 frames: a read-only field for the
// variable output, which frame 1 sets to the variable text, frame 3 to text
// with a cursor, and frame 5 plays from frame 1 again:
const showText = cursor => [
  ...push('output', 'text'),
  ...getVariable(),
  ...push(cursor),
  ...concat(),
  ...setVariable()
]
export const consoleSwf = createSwf(
  [100, 20],
  [
    [
      defineFont(1, '_sans'),
      defineEditText(2, [0, 0, 100, 20], 'output', 1, { isReadOnly: true }),
      placeObject(1, 2),
      doAction(showText(''))
    ],
    [],
    [doAction(showText('_'))],
    [],
    [doAction(gotoFrame(0), play())]
  ]
)

// A Flash 5 colour chooser of 100 × 60 pixels in 2 frames: a clip picker,
// stopped, with a red swatch button from (10, 10) to (30, 30) that sets its
// r, g and b to red on release, and a pad from (40, 10) to (90, 50) that drags
// the clip mousepos while it's pressed. Frame 1 calls the picker's frame
// setColor, which sends 'lingo: setColor()':
export const chooserSwf = createSwf(
  [100, 60],
  [
    [
      defineShape(1, [10, 10, 30, 30], solidFill([255, 0, 0])),
      defineButton(
        2,
        [[1, allStates]],
        [
          {
            conditions: release,
            bytes: setVariables({ r: '255', g: '0', b: '0' })
          }
        ]
      ),
      defineShape(3, [40, 10, 90, 50], solidFill([200, 200, 200])),
      defineButton(
        4,
        [[3, allStates]],
        [
          // Centred on the mouse, anywhere:
          {
            conditions: press,
            bytes: [...push(0, 1, '../mousepos'), ...startDrag()]
          },
          { conditions: release | releaseOutside, bytes: stopDrag() }
        ]
      ),
      defineSprite(5, [
        [placeObject(1, 2), placeObject(2, 4), doAction(stop())],
        [frameLabel('setColor'), doAction(getUrl('lingo: setColor()'))]
      ]),
      defineShape(6, [-2, -2, 2, 2], solidFill([0, 0, 0])),
      defineSprite(7, [[placeObject(1, 6)]]),
      placeObject(1, 5, { name: 'picker' }),
      placeObject(2, 7, { name: 'mousepos', offset: [65, 30] }),
      doAction(push('/picker:setColor'), call())
    ],
    []
  ]
)

// A Flash 5 movie of 100 × 40 pixels with two buttons of 30 × 30, stopped:
// at (5, 5) one that is red, green when the mouse is over it and blue when
// pressed, and at (55, 5) one that is red and blue when pressed, with no over
// state:
export const statesSwf = createSwf(
  [100, 40],
  [
    [
      defineShape(1, [0, 0, 30, 30], solidFill([255, 0, 0])),
      defineShape(2, [0, 0, 30, 30], solidFill([0, 255, 0])),
      defineShape(3, [0, 0, 30, 30], solidFill([0, 0, 255])),
      defineButton(4, [[1, 'up hit'], [2, 'over'], [3, 'down']], []),
      defineButton(5, [[1, 'up hit'], [3, 'down']], []),
      placeObject(1, 4, { offset: [5, 5] }),
      placeObject(2, 5, { offset: [55, 5] }),
      doAction(stop())
    ]
  ]
)

// A Flash 5 message window of 100 × 60 pixels: an input field for the
// variable message from (10, 30) to (90, 50), in a font with small letters,
// 'ü', '!' and '?' only, and a button that sends 'lingo: send()' on Enter:
export const messageSwf = createSwf(
  [100, 60],
  [
    [
      defineOutlineFont(1, 'letters', 'abcdefghijklmnopqrstuvwxyzü!?'),
      defineEditText(2, [10, 30, 90, 50], 'message', 1, { usesOutlines: true }),
      placeObject(1, 2),
      defineShape(3, [0, 0, 10, 10], solidFill([0, 0, 255])),
      defineButton(
        4,
        [[3, allStates]],
        [
          { keyCode: 13, bytes: getUrl('lingo: send()') }
        ]
      ),
      placeObject(2, 4)
    ]
  ]
)

// A Flash 5 date input of 125 × 16 pixels: input fields for the variables y,
// m, d, h and mm side by side, 24 pixels wide and 25 apart:
export const dateSwf = createSwf(
  [125, 16],
  [
    [
      defineFont(1, '_sans'),
      ...['y', 'm', 'd', 'h', 'mm'].flatMap((variable, index) => [
        defineEditText(
          index + 2,
          [index * 25, 0, index * 25 + 24, 16],
          variable,
          1
        ),
        placeObject(index + 1, index + 2)
      ])
    ]
  ]
)

// A Flash 5 movie of 120 × 120 pixels with a square that fills it and masks
// a bar from (0, 0) to (48, 20) above it:
export const maskSwf = createSwf(
  [120, 120],
  [
    [
      defineShape(1, [0, 0, 120, 120], solidFill([0, 0, 255])),
      placeObject(1, 1, { clipDepth: 3 }),
      defineShape(2, [0, 0, 48, 20], solidFill([255, 0, 0])),
      placeObject(2, 2)
    ]
  ]
)

// A Flash 5 movie of 100 × 60 pixels with clips: width plays an arrow in 4
// frames and turns it white on the last, display stops with a square at
// (5, 3) and moves a bar into its place on frame 2, and menu sends frame 1 to
// a missing clip on frame 2 and stops on frame 3. tool, at (20, 20), has a
// button whose down state starts a clip that moves the clip frame to the
// tool's top left, less one:
const moveFrame = index => [
  ...push('/frame', index, '..', index),
  ...getProperty(),
  ...push(1),
  ...subtract(),
  ...setProperty()
]
export const clipsSwf = createSwf(
  [100, 60],
  [
    [
      defineShape(1, [0, 0, 6, 6], solidFill([0, 0, 0])),
      defineSprite(2, [
        [placeObject(1, 1)],
        [],
        [],
        [moveObject(1, { add: [255, 255, 255, 0] })]
      ]),
      placeObject(1, 2, { name: 'width', offset: [70, 10] }),
      defineShape(3, [0, 0, 10, 10], solidFill([0, 0, 255])),
      defineShape(4, [0, 0, 20, 4], solidFill([255, 0, 0])),
      defineSprite(5, [
        [placeObject(1, 3, { offset: [5, 3] }), doAction(stop())],
        [moveObject(1, { id: 4 })]
      ]),
      placeObject(2, 5, { name: 'display', offset: [70, 30] }),
      defineSprite(6, [
        [],
        [doAction(setTarget('missing'), gotoFrame(0), setTarget(''))],
        [doAction(stop())]
      ]),
      placeObject(3, 6, { name: 'menu' }),
      defineShape(7, [0, 0, 12, 12], solidFill([0, 255, 0])),
      defineSprite(8, [[placeObject(1, 7)]]),
      placeObject(4, 8, { name: 'frame' }),
      defineShape(9, [0, 0, 10, 10], solidFill([0, 0, 0])),
      defineSprite(10, [[doAction(moveFrame(0), moveFrame(1))]]),
      defineButton(11, [[9, allStates], [10, 'down']], []),
      defineSprite(12, [[placeObject(1, 11)]]),
      placeObject(5, 12, { name: 'tool', offset: [20, 20] })
    ]
  ]
)

// A Flash 5 movie of 40 × 20 pixels in 2 frames that places a clip on frame 2
// and stops there. The clip shows a button on its frame 1 and removes it on
// frame 2, where it stops:
export const cellsSwf = createSwf(
  [40, 20],
  [
    [
      defineShape(1, [0, 0, 20, 20], solidFill([0, 0, 255])),
      defineButton(2, [[1, allStates]], []),
      defineSprite(3, [
        [placeObject(1, 2)],
        [removeObject(1), doAction(stop())]
      ])
    ],
    [placeObject(1, 3, { name: 'cell' }), doAction(stop())]
  ]
)

// A Flash 5 movie of 100 × 60 pixels in 2 frames that loads the movie at the
// variable url into the clip item/item on frame 2 and stops there. It has an
// input field for the variable scale from (10, 30) to (60, 50) in a font with
// digits and '.' only, and a clip delete with frames labelled true, false and
// other that set its variable value to their label, which goes to false on
// its first frame, as toggle goes to its frame two and plays on:
const setValue = value => [frameLabel(value), doAction(setVariables({ value }))]
export const loaderSwf = createSwf(
  [100, 60],
  [
    [
      defineSprite(1, [[]]),
      defineSprite(2, [[placeObject(1, 1, { name: 'item' })]]),
      placeObject(1, 2, { name: 'item' }),
      defineOutlineFont(3, 'digits', '0123456789.'),
      defineEditText(4, [10, 30, 60, 50], 'scale', 3, { usesOutlines: true }),
      placeObject(2, 4),
      defineSprite(5, [
        [...setValue('true'), doAction(gotoLabel('false'))],
        setValue('false'),
        setValue('other')
      ]),
      placeObject(3, 5, { name: 'delete' }),
      defineSprite(6, [
        [doAction(gotoLabel('two'), play())],
        [frameLabel('two')],
        []
      ]),
      placeObject(4, 6, { name: 'toggle' })
    ],
    [
      doAction(
        push('url'),
        getVariable(),
        push('item/item'),
        loadMovie(),
        stop()
      )
    ]
  ]
)
