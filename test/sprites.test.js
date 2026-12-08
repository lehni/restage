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
import { replaceMember } from '../src/editMovie.js'
import { getPaletteId } from '../src/palettes.js'
import { decodeBitmap } from '../src/bitmaps.js'
import { transformRect } from '../src/matrix.js'
import { readMovie } from './corpus.js'
import { rectangleSwf } from './helpers/swf.js'

const movie = new Movie(readMovie('legoEps'))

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

test('places sprites like the original', () => {
  const boxes = {
    466: [124, 8, 149, 26],
    467: [124, 268, 149, 286],
    496: [157, 446, 175, 471],
    497: [614, 446, 632, 471],
    491: [174, 446, 615, 471],
    468: [7, 329, 149, 381],
    500: [97, 212, 291, 454]
  }
  for (const [channel, bounds] of Object.entries(boxes)) {
    const box = getSpriteBox(movie, getSprite(+channel))
    assert.deepEqual(getBounds(box), bounds, `channel ${channel}`)
  }
})

test('colours 1-bit bitmaps', () => {
  const sprite = getSprite(468)
  assert.equal(getMember(sprite).name, 'Logo')
  assert.deepEqual(
    [...getColors(getSpriteImage(movie, sprite))].sort(),
    ['255,0,0,255', '255,255,255,255']
  )
})

test('makes the back colour transparent with ink 36', () => {
  const sprite = getSprite(500)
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
  // history's frame 1 has a 504 × 1 line, 1 pixel wide, which must stay
  // horizontal and inside its rectangle:
  const history = new Movie(readMovie('history'))
  const sprite = history.score.frames[0].sprites.find(
    sprite => sprite.channel === 331
  )
  assert.deepEqual([sprite.width, sprite.height, sprite.lineSize], [504, 1, 1])
  assert.deepEqual(getSpriteShape(history, sprite), {
    tag: 'line',
    geometry: { x1: 0.5, y1: 0.5, x2: 503.5, y2: 0.5 }
  })
  const region = getSprite(490)
  assert.deepEqual(getSpriteShape(movie, region), {
    tag: 'rect',
    geometry: { x: 0.5, y: 0.5, width: 474, height: 438 }
  })
})

test('draws nothing for shape sprites of no size', () => {
  // Lingo drags frames open from rect(loc, loc):
  const region = { ...getSprite(490), width: 0, height: 0 }
  assert.deepEqual(getSpriteShape(movie, region), {
    tag: 'rect',
    geometry: { x: 0.5, y: 0.5, width: 0, height: 0 }
  })
  // Ovals too, as Lingo makes them from rectangles:
  const { slot, castLib } = movie.addMember({
    ...getMember(region),
    slot: null,
    shapeType: 'oval'
  })
  const oval = { ...region, member: { slot, castLib } }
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
  // Scroll Handle stores 0, 0 with its "center reg point" flag set, and the
  // screenshot has it centred in the scroll bar, at 126–147:
  const sprite = getSprite(463)
  assert.equal(getMember(sprite).name, 'Scroll Handle')
  assert.deepEqual(getMember(sprite).regPoint, [10, 5])
  assert.equal(getBounds(getSpriteBox(movie, sprite))[0], 126)
})

// A sprite record for a member, as Lingo sets one up:
function createRecord(name, record) {
  const { slot, castLib } = movie.members.find(member => member.name === name)
  return {
    member: { slot, castLib },
    ink: 0,
    foreColor: 255,
    backColor: 0,
    loc: [0, 0],
    stretch: false,
    ...record
  }
}

function getPixel({ width, rgba }, x, y) {
  return [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]
}

test('mattes ink 8', () => {
  const image = getSpriteImage(movie, createRecord('Logo', { ink: 8 }))
  assert.equal(getPixel(image, 0, 0)[3], 0)
  assert.ok(getColors(image).has('0,0,0,255'))
})

test('colours deep bitmaps', () => {
  const image = getSpriteImage(
    movie,
    createRecord('am black 1', {
      ink: 8,
      foreColor: [255, 0, 0],
      backColor: [200, 200, 200]
    })
  )
  // An outline pixel, a pixel of the white face and a transparent corner:
  assert.deepEqual(getPixel(image, 0, 9), [255, 0, 0, 255])
  assert.deepEqual(getPixel(image, 20, 20), [200, 200, 200, 255])
  assert.equal(getPixel(image, 0, 0)[3], 0)
  // Director colours their greys bit by bit, as QuickDraw did: with a black
  // fore colour, 0x50 and 0xaf keep the bits they share with 200 (0xc8):
  const gray = getSpriteImage(
    movie,
    createRecord('am black 1', {
      ink: 8,
      foreColor: [0, 0, 0],
      backColor: [200, 200, 200]
    })
  )
  assert.deepEqual(getPixel(gray, 16, 1), [0x40, 0x40, 0x40, 255])
  assert.deepEqual(getPixel(gray, 10, 3), [0x88, 0x88, 0x88, 255])
})

test('places text sprites at their loc with their member size', () => {
  const sprite = createRecord('EPS am1', {
    loc: [10, 20],
    width: 5,
    height: 5,
    stretch: true,
    rotation: 0,
    flipH: false,
    flipV: false
  })
  assert.deepEqual(getBounds(getSpriteBox(movie, sprite)), [10, 20, 916, 620])
})

test('skews sprites around their registration point', () => {
  const getMatrix = record =>
    getSpriteBox(
      movie,
      createRecord('Logo', {
        rotation: 0,
        flipH: false,
        flipV: false,
        ...record
      })
    ).matrix.map(value => Math.round(value * 1000) / 1000 + 0)
  // Skewing turns the sprite's vertical edges, by 180° upside down:
  assert.deepEqual(getMatrix({ skew: 180 }), getMatrix({ flipV: true }))
  const [a, b, c, d] = getMatrix({ skew: 30 })
  assert.deepEqual([a, b, c, d], [1, 0, -0.5, 0.866])
})

test('places fields in their box, with border, margin and shadow', () => {
  const playDesign = new Movie(readMovie('playDesign'))
  const sprite = playDesign.score.frames[0].sprites.find(
    sprite => sprite.channel === 37
  )
  const field = playDesign.getMember(sprite.member.slot, sprite.member.castLib)
  field.boxDropShadow = 2
  // 71 by 13 inside a border of 1 and a margin of 2, of which Director adds
  // only half above and below, at the sprite's loc:
  assert.deepEqual(
    getBounds(getSpriteBox(playDesign, sprite)),
    [10, 471, 89, 490]
  )
})

test('keys out the back colour of 32-bit bitmaps without tinting them', () => {
  // Fever's brushes draw black on grey, which its screen's back colour clears:
  const fever = new Movie(readMovie('fever'))
  const brush = fever.members.find(member => member.name === 'brush10')
  const { rgba } = getSpriteImage(fever, {
    member: { castLib: brush.castLib, slot: brush.slot },
    ink: 36,
    foreColor: 255,
    backColor: [240, 240, 240]
  })
  // A grey pixel, then a black one:
  assert.deepEqual([...rgba.subarray(0, 8)], [240, 240, 240, 0, 0, 0, 0, 255])
})

test('places checkboxes to the left of their text', () => {
  const playDesign = new Movie(readMovie('playDesign'))
  const sprite = playDesign.score.frames[0].sprites.find(
    sprite => sprite.channel === 18
  )
  // The 43 by 12 of 'rotate', after a box 16 pixels wide, and a pixel taller
  // for the text that Director draws a pixel lower:
  assert.deepEqual(
    getBounds(getSpriteBox(playDesign, sprite)),
    [9, 271, 68, 284]
  )
})

test('places stretched sprites on whole pixels', () => {
  // Director draws the trash can, 58 by 64 stretched to 71 by 79 around its
  // centre at 49, 544, from 13, 504, where its hairlines fall on pixels:
  const playDesign = new Movie(readMovie('playDesign'))
  const sprite = playDesign.score.frames[0].sprites.find(
    sprite => sprite.channel === 16
  )
  assert.deepEqual(getSpriteBox(playDesign, sprite).matrix.slice(4), [13, 504])
})

test('colours and places Flash sprites', async () => {
  const flashMovie = new Movie(
    await replaceMember(movie, 'am black 1', rectangleSwf)
  )
  const sprite = createRecord('am black 1', {
    ink: 8,
    loc: [100, 100],
    rotation: 0,
    flipH: false,
    flipV: false
  })
  // A black fore colour leaves the colours as they are:
  const colors = [[255, 255, 255], [255, 0, 255], [0, 0, 0]]
  assert.deepEqual(colors.map(getSpriteTint(flashMovie, sprite)), colors)
  // Others multiply them, so white turns blue, as Vectorama's white items
  // take the colour they are given:
  assert.deepEqual(
    colors.map(
      getSpriteTint(flashMovie, {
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
      getSpriteTint(flashMovie, { ...sprite, backColor: [200, 200, 200] })
    ),
    [[200, 200, 200], [200, 0, 200], [0, 0, 0]]
  )
  const [regX, regY] = getMember(sprite).regPoint
  assert.deepEqual(
    getBounds(getSpriteBox(flashMovie, sprite)),
    [100 - regX, 100 - regY, 120 - regX, 110 - regY]
  )
})

test('shows Flash members without scaling around their origin point', () => {
  const playground = new Movie(readMovie('playground'))
  const getRect = name => {
    const member = playground.members.find(member => member.name === name)
    return getFlashRect(member, new FlashMovie(member.swf))
  }
  // The message button shows 16 of its movie's 18 pixels, around (8, 8):
  assert.deepEqual(getRect('func message'), [0, 0, 16, 16])
  // Others stretch their whole movie to their rect:
  assert.deepEqual(getRect('draw window'), [0, 0, 166, 90.5])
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
