import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import {
  getSpriteBox,
  getSpriteColor,
  getSpriteImage,
  getSpriteShape,
  getSpriteTint,
  getFlashRect,
  getViewRect
} from '../src/sprites.js'
import { FlashMovie } from '../src/runtime/FlashMovie.js'
import { getPaletteId } from '../src/palettes.js'
import { decodeBitmap } from '../src/bitmaps.js'
import { transformRect } from '../src/matrix.js'
import { layoutText } from '../src/texts.js'
import { readTestMovie } from './helpers/movies.js'

// One frame of sprites, measured in Director 8.5 with each sprite's quad and
// the stage's image on its third frame:
const movie = new Movie(readTestMovie('sprites'))

function getSprite(channel) {
  return movie.score.frames[0].sprites.find(
    sprite => sprite.channel === channel
  )
}

function getMember(sprite) {
  return movie.getMember(sprite.member.slot, sprite.member.castLib)
}

// The rectangle a box covers on stage, as [left, top, right, bottom]:
function getBounds({ width, height, matrix }) {
  return transformRect(matrix, [0, 0, width, height]).map(Math.round)
}

function getColors({ rgba }) {
  const colors = new Set()
  for (let i = 0; i < rgba.length; i += 4) {
    colors.add([...rgba.subarray(i, i + 4)].join(','))
  }
  return colors
}

function getPixel({ width, rgba }, x, y) {
  return [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
}

test('places sprites as Director does', () => {
  // The arrows have their registration point at 0, 0, and flip and turn
  // around it:
  const boxes = {
    2: [10, 10, 35, 28],
    3: [40, 22, 65, 40],
    4: [70, 15, 88, 40],
    5: [82, 15, 100, 40],
    6: [10, 60, 50, 80],
    14: [174, 14, 206, 46]
  }
  for (const [channel, bounds] of Object.entries(boxes)) {
    const box = getSpriteBox(movie, getSprite(+channel))
    assert.deepEqual(getBounds(box), bounds, `channel ${channel}`)
  }
})

test('colours 1-bit bitmaps', () => {
  const sprite = getSprite(6)
  assert.equal(getMember(sprite).name, 'logo')
  assert.deepEqual(
    [...getColors(getSpriteImage(movie, sprite))].sort(),
    ['255,0,0,255', '255,255,255,255']
  )
})

test('makes the back colour transparent with ink 36', () => {
  const sprite = getSprite(14)
  assert.equal(sprite.ink, 36)
  const bitmap = decodeBitmap(movie, getMember(sprite))
  const { rgba } = getSpriteImage(movie, sprite)
  let transparent = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const isWhite = bitmap.rgba.subarray(i, i + 3).every(value => value === 255)
    assert.equal(rgba[i + 3], isWhite ? 0 : 255)
    transparent += isWhite
  }
  assert.ok(transparent > 0)
})

test('resolves palette colours', () => {
  assert.deepEqual(getSpriteColor(movie, 255), [0, 0, 0])
  assert.deepEqual(getSpriteColor(movie, 0), [255, 255, 255])
  assert.deepEqual(getSpriteColor(movie, [255, 0, 0]), [255, 0, 0])
})

test(`fills a shape sprite's rectangle with its lines`, () => {
  // Director draws the frame's line of 1 inside its 120 × 30:
  const frame = getSprite(8)
  assert.deepEqual([frame.width, frame.height, frame.lineSize], [120, 30, 1])
  assert.deepEqual(getSpriteShape(movie, frame), {
    tag: 'rect',
    geometry: { x: 0.5, y: 0.5, width: 119, height: 29 }
  })
})

test('draws lines from corner to corner of their rect', () => {
  // Director 8.5 draws the lines drawn by hand inside their rect: those of 2
  // pixels in 80 × 40 down and up by their direction, from (1, 1) to
  // (79, 39), and that of 1 pixel in 40 × 20 from its first pixel to its last:
  const lines = new Movie(readTestMovie('lines'))
  const [down, up, thin] = lines.score.frames[0].sprites.map(sprite =>
    getSpriteShape(lines, sprite)
  )
  assert.deepEqual(down, {
    tag: 'line',
    geometry: { x1: 1, y1: 1, x2: 79, y2: 39 }
  })
  assert.deepEqual(up, {
    tag: 'line',
    geometry: { x1: 1, y1: 39, x2: 79, y2: 1 }
  })
  assert.deepEqual(thin, {
    tag: 'line',
    geometry: { x1: 0.5, y1: 0.5, x2: 39.5, y2: 19.5 }
  })
})

test('draws nothing for shape sprites of no size', () => {
  // Lingo drags frames open from rect(loc, loc):
  const frame = { ...getSprite(8), width: 0, height: 0 }
  assert.deepEqual(getSpriteShape(movie, frame), {
    tag: 'rect',
    geometry: { x: 0.5, y: 0.5, width: 0, height: 0 }
  })
  // Ovals too, as Lingo makes them from rectangles:
  const { slot, castLib } = movie.addMember({
    ...getMember(frame),
    slot: null,
    shapeType: 'oval'
  })
  const oval = { ...frame, member: { slot, castLib } }
  assert.deepEqual(getSpriteShape(movie, oval), {
    tag: 'ellipse',
    geometry: { cx: 0.5, cy: 0.5, rx: 0, ry: 0 }
  })
})

test('reads stored palette ids', () => {
  // Built-in ids are stored plus one, System Mac (-1) as 0:
  assert.equal(getPaletteId(0), -1)
  assert.equal(getPaletteId(-101), -102)
  assert.equal(getPaletteId(42), 42)
})

test('centres registration points when the member says so', () => {
  // The handle's registration point was set to 0, 0 before it was centred:
  const sprite = getSprite(19)
  assert.equal(getMember(sprite).name, 'handle')
  assert.deepEqual(getMember(sprite).regPoint, [10, 5])
  assert.deepEqual(
    getBounds(getSpriteBox(movie, sprite)),
    [250, 105, 271, 116]
  )
})

test('mattes ink 8', () => {
  // The logo's white border shows the backdrop, its inside stays black:
  const image = getSpriteImage(movie, getSprite(15))
  assert.equal(getPixel(image, 0, 0)[3], 0)
  assert.equal(getPixel(image, 2, 2)[3], 0)
  assert.deepEqual(getPixel(image, 20, 10), [0, 0, 0, 255])
})

test('colours deep bitmaps', () => {
  // Greys of 0, 0x50, 0xaf and white, coloured bit by bit as QuickDraw did:
  // with a black fore colour, 0x50 and 0xaf keep the bits they share with
  // the back colour of 200 (0xc8). Ink 8 mattes the white:
  const getPixels = channel => {
    const image = getSpriteImage(movie, getSprite(channel))
    return [4, 12, 20, 28].map(x => getPixel(image, x, 4))
  }
  const [black, dark, light, white] = getPixels(16)
  assert.deepEqual(
    [black, dark, light],
    [
      [255, 0, 0, 255],
      [239, 64, 64, 255],
      [216, 136, 136, 255]
    ]
  )
  assert.equal(white[3], 0)
  assert.deepEqual(getPixels(17).slice(0, 3), [
    [0, 0, 0, 255],
    [64, 64, 64, 255],
    [136, 136, 136, 255]
  ])
})

test('places text sprites at their loc with their member size', () => {
  const sprite = getSprite(10)
  assert.ok(sprite.stretch)
  assert.deepEqual([sprite.width, sprite.height], [5, 5])
  assert.deepEqual(
    getBounds(getSpriteBox(movie, sprite)),
    [10, 138, 70, 153]
  )
})

test('skews sprites around their registration point', () => {
  // Skewing turns the sprite's vertical edges, as Director's quad shows:
  const { width, height, matrix } = getSpriteBox(movie, getSprite(7))
  const [a, b, c, d, e, f] = matrix
  const corners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height]
  ].map(([x, y]) =>
    [a * x + c * y + e, b * x + d * y + f].map(
      value => Math.round(value * 100) / 100
    )
  )
  assert.deepEqual(corners, [
    [85, 61.34],
    [125, 61.34],
    [115, 78.66],
    [75, 78.66]
  ])
  // By 180°, upside down:
  const getMatrix = record =>
    getSpriteBox(movie, { ...getSprite(7), ...record }).matrix.map(
      value => Math.round(value * 1000) / 1000 + 0
    )
  assert.deepEqual(
    getMatrix({ skew: 180 }),
    getMatrix({ skew: 0, flipV: true })
  )
})

test('places fields in their box, with border, margin and shadow', () => {
  // 71 by 13 inside a border of 1 and a margin of 2, of which Director adds
  // only half above and below, and a shadow of 2:
  assert.deepEqual(
    getBounds(getSpriteBox(movie, getSprite(11))),
    [10, 158, 89, 177]
  )
})

test('keys out the back colour of 32-bit bitmaps without tinting them', () => {
  // The brush's grey is its sprite's back colour, its stroke stays black:
  const image = getSpriteImage(movie, getSprite(18))
  assert.equal(getPixel(image, 0, 0)[3], 0)
  assert.deepEqual(getPixel(image, 16, 4), [0, 0, 0, 255])
})

test('places checkboxes to the left of their text, as high as it', () => {
  // A box 16 pixels wide before the button's 200, and a pixel taller for the
  // text that Director draws a pixel lower. Director 8.5 makes it 17 high
  // with Windows' Arial:
  const sprite = getSprite(12)
  const { height } = layoutText(getMember(sprite), name => movie.getFont(name))
  assert.deepEqual(
    getBounds(getSpriteBox(movie, sprite)),
    [10, 182, 226, 182 + height + 1]
  )
})

test('places stretched sprites on whole pixels', () => {
  // Director draws the can, 29 by 32 stretched to 36 by 40 around its
  // registration point at 290, 200, from 273, 180:
  assert.deepEqual(
    getSpriteBox(movie, getSprite(13)).matrix.slice(4),
    [
      273, 180
    ]
  )
})

test('colours and places Flash sprites', () => {
  const player = new Movie(readTestMovie('player'))
  const member = player.members.find(member => member.name === 'rectangle')
  const sprite = {
    member: { slot: member.slot, castLib: member.castLib },
    ink: 8,
    foreColor: 255,
    backColor: 0,
    loc: [100, 100],
    stretch: false,
    rotation: 0,
    flipH: false,
    flipV: false
  }
  // A black fore colour leaves the colours as they are:
  const colors = [[255, 255, 255], [255, 0, 255], [0, 0, 0]]
  assert.deepEqual(colors.map(getSpriteTint(player, sprite)), colors)
  // Others multiply them, so white turns blue, as Vectorama's white items
  // take the colour they are given:
  assert.deepEqual(
    colors.map(
      getSpriteTint(player, {
        ...sprite,
        foreColor: [0, 0, 255],
        backColor: [255, 255, 255]
      })
    ),
    [[0, 0, 255], [0, 0, 255], [0, 0, 0]]
  )
  // Back colours multiply them too, as Lego Font Creator greys selected
  // bricks, the bitmaps it drew them as taking the back colour for white:
  assert.deepEqual(
    colors.map(
      getSpriteTint(player, { ...sprite, backColor: [200, 200, 200] })
    ),
    [[200, 200, 200], [200, 0, 200], [0, 0, 0]]
  )
  // Centred on its loc, 20 by 10:
  assert.deepEqual(
    getBounds(getSpriteBox(player, sprite)),
    [90, 95, 110, 105]
  )
})

test('shows Flash members without scaling around their origin point', () => {
  const getRect = name => {
    const member = movie.members.find(member => member.name === name)
    return getFlashRect(member, new FlashMovie(member.swf))
  }
  // Director 8.5 shows the member's 20 × 10 of its movie around (5, 5):
  assert.deepEqual(getRect('centered'), [-5, 0, 15, 10])
  // Others stretch their whole movie to their rect:
  assert.deepEqual(getRect('stretched'), [0, 0, 20, 10])
})

test('fits members into their sprites by their scale mode', () => {
  // A 20 × 10 Flash movie in a sprite of 200 × 200, as Director 8.5 shows it:
  const rect = [0, 0, 20, 10]
  const size = { width: 20, height: 10 }
  const box = { width: 200, height: 200 }
  const getRect = scaleMode => getViewRect(rect, size, box, scaleMode)
  assert.deepEqual(getRect('autoSize'), [0, 0, 20, 10])
  assert.deepEqual(getRect('exactFit'), [0, 0, 20, 10])
  assert.deepEqual(getRect('showAll'), [0, -5, 20, 15])
  assert.deepEqual(getRect('noBorder'), [5, 0, 15, 10])
  assert.deepEqual(getRect('noScale'), [-90, -95, 110, 105])
})
