import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import {
  equals,
  float,
  image,
  point,
  rect,
  rgb,
  symbol
} from '../src/lingo/values.js'
import { getFlashRect } from '../src/sprites.js'
import { loadForm, readTestMovie } from './helpers/movies.js'

test('rounds locZ to whole layers', () => {
  const player = new Player(new Movie(readTestMovie('player')))
  const sprite = player.getSprite(5)
  sprite.locZ = float(-1234.56)
  assert.equal(sprite.locZ, -1235)
  sprite.locZ = 2.4
  assert.equal(sprite.locZ, 2)
})

test('has a sprite 0, as Lingo asks for it when there is no sprite', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const sprite = player.lingo.sprite(0)
  assert.equal(sprite.spriteNum, 0)
  assert.equal(sprite.member, player.lingo.member(0))
  assert.throws(() => player.lingo.sprite(-1), /Invalid sprite number: -1/)
})

test(`tells its ilk and its member's`, async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const { ilk, member, sprite } = player.lingo
  assert.equal(ilk(sprite(5)), symbol('sprite'))
  assert.equal(ilk(sprite(5), symbol('sprite')), true)
  assert.equal(ilk(member(1)), symbol('member'))
})

test('calls a handler on all behaviours that have it', () => {
  const player = new Player(new Movie(readTestMovie('player')))
  const sprite = player.getSprite(5)
  const calls = []
  // As Vectorama's windows share their behaviour with their own:
  sprite.scriptInstanceList.push(
    {
      show(show) {
        calls.push(['window', show])
        return 'shown'
      }
    },
    {
      show(show) {
        calls.push(['chooser', show])
      }
    }
  )
  assert.equal(sprite.show(true), 'shown')
  assert.deepEqual(calls, [['window', true], ['chooser', true]])
})

test('takes members by their number or name, as Director 4 did', () => {
  const player = new Player(new Movie(readTestMovie('player')))
  const sprite = player.getSprite(14)
  sprite.member = 10
  assert.equal(sprite.member.number, 10)
  assert.ok(sprite.member.width > 0)
  sprite.member = 'box'
  assert.equal(sprite.member.name, 'box')
})

test('skews sprites from Lingo', () => {
  const player = new Player(new Movie(readTestMovie('player')))
  const sprite = player.getSprite(14)
  sprite.member = 'box'
  const { rect } = sprite
  sprite.skew = 180
  // Upside down around its registration point, in the same rect:
  assert.equal(sprite.skew, 180)
  assert.deepEqual(sprite.rect, rect)
  sprite.skew = 45
  assert.ok(sprite.rect.width > rect.width)
})

test('keeps rotation and blend as numbers', () => {
  const player = new Player(new Movie(readTestMovie('player')))
  const sprite = player.getSprite(5)
  sprite.rotation = float(30.5)
  sprite.blend = float(50)
  // The stage writes them into CSS:
  assert.equal(`${sprite.rotation} ${sprite.blend}`, '30.5 50')
})

test('sizes sprites', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const sprite = Object.values(player.sprites).find(
    sprite => sprite.getMemberData()?.type === 'shape'
  )
  const { left, top } = sprite.rect
  sprite.width = 30
  sprite.height = float(20.4)
  assert.deepEqual(
    [sprite.left, sprite.top, sprite.width, sprite.height],
    [left, top, 30, 20]
  )
})

test('hits bitmaps with background transparent ink on their whole box', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const sprite = Object.values(player.sprites).find(
    sprite => sprite.getMemberData()?.type === 'bitmap'
  )
  sprite.ink = 36
  sprite.visible = true
  // A pixel the ink makes transparent, as the white cells of Vectorama's user
  // bar, where clicks pick users:
  const image = sprite.getImage()
  const index = image.rgba.findIndex((value, i) => i % 4 === 3 && value === 0)
  assert.ok(index >= 0)
  const { left, top, width, height } = sprite.rect
  const pixel = index / 4
  const loc = point(
    left + (pixel % image.width + 0.5) * width / image.width,
    top + (Math.floor(pixel / image.width) + 0.5) * height / image.height
  )
  assert.equal(sprite.hitTest(loc), true)
})

test('hits Flash sprites on their shapes', async () => {
  // Sprite 7 shows the Flash rectangle:
  const movie = new Movie(readTestMovie('player'))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(7)
  const member = movie.members.find(member => member.name === 'rectangle')
  sprite.loc = point(100, 100)
  sprite.ink = 8
  sprite.visible = true
  const [regX, regY] = member.regPoint
  const isHit = (x, y) =>
    sprite.hitTest({ locH: 100 - regX + x, locV: 100 - regY + y })
  assert.deepEqual([sprite.width, sprite.height], [20, 10])
  // The rectangle is 2 pixels away from the movie's edges:
  assert.deepEqual(
    [isHit(10, 5), isHit(1, 1), isHit(19, 9)],
    [true, false, false]
  )
  sprite.member.clickMode = symbol('boundingBox')
  assert.equal(sprite.member.clickMode, symbol('boundingBox'))
  assert.deepEqual([isHit(1, 1), isHit(19, 9)], [true, true])
  // A sprite's own click mode wins over its member's:
  sprite.member.clickMode = symbol('opaque')
  assert.equal(sprite.clickMode, symbol('opaque'))
  sprite.clickMode = symbol('boundingBox')
  assert.equal(sprite.member.clickMode, symbol('opaque'))
  assert.deepEqual([isHit(1, 1), isHit(19, 9)], [true, true])
})

test('bounds rotated sprites in their rect', async () => {
  // Sprite 7 shows the Flash rectangle:
  const movie = new Movie(readTestMovie('player'))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(7)
  const member = movie.members.find(member => member.name === 'rectangle')
  sprite.loc = point(100, 100)
  sprite.rotation = 90
  const [regX, regY] = member.regPoint
  // The 20 × 10 box turns around its registration point:
  assert.deepEqual(
    [sprite.left, sprite.top, sprite.right, sprite.bottom],
    [90 + regY, 100 - regX, 100 + regY, 120 - regX]
  )
  assert.deepEqual([sprite.width, sprite.height], [20, 10])
})

test('tells whether the mouse is over a button of its Flash movie', async () => {
  const { player, sprite } = await loadForm()
  // Stage points next to the form's red button and on it, in its pixels:
  const { left, top, width, height } = sprite.rect
  const [, , movieWidth, movieHeight] = sprite.getFlash().movie.rect
  const getLoc = (x, y) =>
    point(left + x * width / movieWidth, top + y * height / movieHeight)
  player.mouseMove(getLoc(50, 5))
  assert.equal(sprite.mouseOverButton, false)
  player.mouseMove(getLoc(20, 30))
  assert.equal(sprite.mouseOverButton, true)
})

test('drives Flash sprites from Lingo', async () => {
  const { sprite } = await loadForm()
  sprite.setVariable('text', 42)
  sprite.goToFrame(3)
  sprite.stop()
  assert.deepEqual(
    [sprite.getVariable('text'), sprite.frame, sprite.playing],
    ['42', 3, false]
  )
  sprite.setFlashProperty('', symbol('scaleX'), 50)
  sprite.frame = 1
  assert.equal(sprite.frame, 1)
})

test('reaches Flash variables directly, as Director MX 2004 does', async () => {
  const { sprite } = await loadForm()
  sprite.setVariable('text', 'hello')
  assert.equal(sprite.propDirectAccess, true)
  assert.equal(sprite.text, 'hello')
  sprite.text = 'there'
  assert.equal(sprite.getVariable('text'), 'there')
  sprite.propDirectAccess = false
  assert.throws(() => {
    sprite.text = 'again'
  }, /Unknown sprite property/)
})

test('passes text to Flash as Director did on the Mac', async () => {
  const { sprite } = await loadForm()
  // Flash 5 keeps text in Windows Latin-1, where Director reads the same
  // bytes as MacRoman, so a typed 'ü' (0xfc) reaches Lingo as '¸', which
  // Vectorama converts back, and Lingo's 'ü' (0x9f) shows as 'Ÿ':
  const { root } = sprite.getFlash()
  root.setVariable('text', 'ü')
  assert.equal(sprite.getVariable('text'), '¸')
  sprite.setVariable('text', 'ü')
  assert.equal(root.getVariable('text'), 'Ÿ')
})

// Measured in Director 7 and 8.5: the scale of Flash members scales their
// movie in their rect, around its centre, and leaves the rect and the
// registration point as they are:
test('scales the movies of Flash members, not their rect', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const rectangle = player.lingo.member('rectangle')
  rectangle.scale = 100 / 1.75
  assert.deepEqual(
    [rectangle.width, rectangle.height, rectangle.regPoint],
    [20, 10, point(10, 5)]
  )
  rectangle.regPoint = point(8, 4)
  rectangle.scale = 200 / 1.75
  assert.deepEqual(rectangle.regPoint, point(8, 4))
  // Sprite 7 shows the 20 × 10 movie at 8 / 7 of its size:
  const sprite = player.getSprite(7)
  assert.deepEqual(
    getFlashRect(sprite.getMemberData(), sprite.getFlash()),
    [1.25, 0.625, 18.75, 9.375]
  )
})

test('sets the line size of shapes', () => {
  const player = new Player(new Movie(readTestMovie('player')))
  const sprite = player.getSprite(5)
  sprite.lineSize = 1
  assert.equal(sprite.lineSize, 1)
})

test('draws the image Lingo gives a bitmap member', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { member, sprite } = player.lingo
  const preview = member('box')
  const picture = image(4, 3, 32)
  // The top left pixel is blue:
  picture.rgba.set([0, 0, 255, 255], 0)
  preview.image = picture
  assert.deepEqual([preview.width, preview.height], [4, 3])
  // New images are centred on the sprite:
  assert.ok(equals(preview.regPoint, point(2, 1)))
  assert.ok(equals(preview.image.getPixel(0, 0), rgb(0, 0, 255)))
  const spr = sprite(14)
  spr.member = preview
  assert.deepEqual([...spr.getImage().rgba.subarray(0, 4)], [0, 0, 255, 255])
  // Lingo draws into the image it reads, which is the member's own:
  const green = image(1, 1, 32)
  green.rgba.set([0, 255, 0, 255])
  preview.image.copyPixels(green, rect(0, 0, 1, 1), rect(0, 0, 1, 1))
  assert.ok(equals(preview.image.getPixel(0, 0), rgb(0, 255, 0)))
  assert.deepEqual([...spr.getImage().rgba.subarray(0, 4)], [0, 255, 0, 255])
  // Sprites already showing it draw the next image:
  picture.rgba.set([255, 0, 0, 255], 0)
  preview.image = picture
  assert.deepEqual([...spr.getImage().rgba.subarray(0, 4)], [255, 0, 0, 255])
})

test('reads and sets the scale modes of members and sprites', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { member, sprite } = player.lingo
  // Measured in Director 8.5, with the scale modes the movie gave them:
  assert.equal(member('fixed').scaleMode, symbol('noScale'))
  assert.equal(member('rectangle').scaleMode, symbol('autoSize'))
  assert.equal(member('line').scaleMode, symbol('noScale'))
  const shape = player.createObject(symbol('vectorShape'))
  assert.equal(shape.scaleMode, symbol('autoSize'))
  shape.scaleMode = symbol('showAll')
  assert.equal(shape.scaleMode, symbol('showAll'))
  // Sprites take their member's, until they get their own:
  const window = sprite(1)
  window.member = member('rectangle')
  assert.equal(window.scaleMode, symbol('autoSize'))
  window.scaleMode = symbol('exactFit')
  assert.equal(window.scaleMode, symbol('exactFit'))
  assert.equal(member('rectangle').scaleMode, symbol('autoSize'))
})

test('draws members directly to the stage, as sprites tell', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { member, sprite } = player.lingo
  assert.equal(member('rectangle').directToStage, false)
  const shape = player.createObject(symbol('vectorShape'))
  assert.equal(shape.directToStage, false)
  // Sprites take their member's, until they get their own:
  const window = sprite(1)
  window.member = member('rectangle')
  member('rectangle').directToStage = 1
  assert.equal(window.directToStage, true)
  window.directToStage = 0
  assert.equal(window.directToStage, false)
  assert.equal(member('rectangle').directToStage, true)
})

test('finds sprites under the mouse by channel, even drawn to the stage', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { member, sprite, rollOver } = player.lingo
  for (const channel of [1, 2]) {
    sprite(channel).member = member('rectangle')
    sprite(channel).rect = rect(0, 0, 200, 200)
  }
  sprite(1).directToStage = 1
  player.mouseLoc = [50, 50]
  assert.equal(rollOver(), 2)
})
