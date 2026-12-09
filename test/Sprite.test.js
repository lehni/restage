import { readFileSync } from 'node:fs'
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
import { replaceMember } from '../src/editMovie.js'
import { feverMouse, readMovie } from './corpus.js'
import { rectangleSwf } from './helpers/swf.js'

test('rounds locZ to whole layers', () => {
  const player = new Player(new Movie(readMovie('legoEps')))
  const sprite = player.getSprite(5)
  sprite.locZ = float(-1234.56)
  assert.equal(sprite.locZ, -1235)
  sprite.locZ = 2.4
  assert.equal(sprite.locZ, 2)
})

test('has a sprite 0, as Lingo asks for it when there is no sprite', async () => {
  const player = await Player.load(new Movie(readMovie('legoEps')))
  const sprite = player.lingo.sprite(0)
  assert.equal(sprite.spriteNum, 0)
  assert.equal(sprite.member, player.lingo.member(0))
  assert.throws(() => player.lingo.sprite(-1), /Invalid sprite number: -1/)
})

test(`tells its ilk and its member's`, async () => {
  const player = await Player.load(new Movie(readMovie('legoEps')))
  player.tick()
  const { ilk, member, sprite } = player.lingo
  assert.equal(ilk(sprite(5)), symbol('sprite'))
  assert.equal(ilk(sprite(5), symbol('sprite')), true)
  assert.equal(ilk(member(1)), symbol('member'))
})

test('calls a handler on all behaviours that have it', () => {
  const player = new Player(new Movie(readMovie('legoEps')))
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
  const player = new Player(new Movie(readMovie('autobahn')))
  const sprite = player.getSprite(3)
  sprite.member = 10
  assert.equal(sprite.member.number, 10)
  assert.ok(sprite.member.width > 0)
  sprite.member = 'shot'
  assert.equal(sprite.member.name, 'shot')
})

test('skews sprites from Lingo', () => {
  const player = new Player(new Movie(readMovie('autobahn')))
  const sprite = player.getSprite(3)
  sprite.member = 10
  const { rect } = sprite
  sprite.skew = 180
  // Upside down around its registration point, in the same rect:
  assert.equal(sprite.skew, 180)
  assert.deepEqual(sprite.rect, rect)
  sprite.skew = 45
  assert.ok(sprite.rect.width > rect.width)
})

test('keeps rotation and blend as numbers', () => {
  const player = new Player(new Movie(readMovie('legoEps')))
  const sprite = player.getSprite(5)
  sprite.rotation = float(30.5)
  sprite.blend = float(50)
  // The stage writes them into CSS:
  assert.equal(`${sprite.rotation} ${sprite.blend}`, '30.5 50')
})

test('sizes sprites', async () => {
  const player = await Player.load(new Movie(readMovie('legoEps')))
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
  const player = await Player.load(new Movie(readMovie('legoEps')))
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
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(
    await replaceMember(target, 'am black 1', rectangleSwf)
  )
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  const member = movie.members.find(member => member.name === 'am black 1')
  sprite.setMemberData(member)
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
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(
    await replaceMember(target, 'am black 1', rectangleSwf)
  )
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  const member = movie.members.find(member => member.name === 'am black 1')
  sprite.setMemberData(member)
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
  const drawSwf = new Movie(readMovie('playground')).members.find(
    member => member.name === 'draw window'
  ).swf
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(await replaceMember(target, 'am black 1', drawSwf))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  sprite.setMemberData(
    movie.members.find(member => member.name === 'am black 1')
  )
  sprite.loc = point(200, 200)
  sprite.visible = true
  // Stage points of the window's title and of its pen button, in its pixels:
  const { left, top, width, height } = sprite.rect
  const [, , movieWidth, movieHeight] = sprite.getFlash().movie.rect
  const getLoc = (x, y) =>
    point(left + x * width / movieWidth, top + y * height / movieHeight)
  player.mouseMove(getLoc(30, 8))
  assert.equal(sprite.mouseOverButton, false)
  player.mouseMove(getLoc(18, 30))
  assert.equal(sprite.mouseOverButton, true)
})

test('drives Flash sprites from Lingo', async () => {
  const consoleSwf = new Movie(readMovie('playground')).members.find(
    member => member.name === 'console'
  ).swf
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(await replaceMember(target, 'am black 1', consoleSwf))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  sprite.setMemberData(
    movie.members.find(member => member.name === 'am black 1')
  )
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
  const consoleSwf = new Movie(readMovie('playground')).members.find(
    member => member.name === 'console'
  ).swf
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(await replaceMember(target, 'am black 1', consoleSwf))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  sprite.setMemberData(
    movie.members.find(member => member.name === 'am black 1')
  )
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
  const consoleSwf = new Movie(readMovie('playground')).members.find(
    member => member.name === 'console'
  ).swf
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(await replaceMember(target, 'am black 1', consoleSwf))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  sprite.setMemberData(
    movie.members.find(member => member.name === 'am black 1')
  )
  // Flash 5 keeps text in Windows Latin-1, where Director reads the same
  // bytes as MacRoman, so a typed 'ü' (0xfc) reaches Lingo as '¸', which the
  // playground converts back, and Lingo's 'ü' (0x9f) shows as 'Ÿ':
  const { root } = sprite.getFlash()
  root.setVariable('text', 'ü')
  assert.equal(sprite.getVariable('text'), '¸')
  sprite.setVariable('text', 'ü')
  assert.equal(root.getVariable('text'), 'Ÿ')
})

test('keeps the registration point of scaled Flash members in place', async () => {
  // Autobahn's shots scale their member, and still fly down the lane:
  const player = await Player.load(new Movie(readMovie('autobahn')))
  const shot = player.lingo.member('shot')
  shot.scale = 100 / 1.75
  assert.deepEqual(
    [shot.width, shot.height, shot.regPoint],
    [33, 23, point(16, 11)]
  )
  // A registration point set at a scale scales with the member:
  shot.regPoint = point(8, 4)
  shot.scale = 200 / 1.75
  assert.deepEqual(shot.regPoint, point(16, 8))
})

test('sets the line size of shapes', () => {
  const player = new Player(new Movie(readMovie('legoEps')))
  const sprite = player.getSprite(5)
  sprite.lineSize = 1
  assert.equal(sprite.lineSize, 1)
})

test('draws the image Lingo gives a bitmap member', async () => {
  const player = await Player.load(new Movie(readMovie('history')))
  const { member, sprite } = player.lingo
  const preview = member('preview1')
  const picture = image(4, 3, 32)
  // The top left pixel is blue:
  picture.rgba.set([0, 0, 255, 255], 0)
  preview.image = picture
  assert.deepEqual([preview.width, preview.height], [4, 3])
  // New images are centred on the sprite:
  assert.ok(equals(preview.regPoint, point(2, 1)))
  assert.ok(equals(preview.image.getPixel(0, 0), rgb(0, 0, 255)))
  const spr = sprite(100)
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
  const player = await Player.load(new Movie(readMovie('playground')))
  const { member, sprite } = player.lingo
  assert.equal(member('func message').scaleMode, symbol('noScale'))
  assert.equal(member('draw window').scaleMode, symbol('autoSize'))
  const mouse = await Player.load(
    new Movie(new Uint8Array(readFileSync(feverMouse)))
  )
  assert.equal(mouse.lingo.member('line').scaleMode, symbol('noScale'))
  const shape = player.createObject(symbol('vectorShape'))
  assert.equal(shape.scaleMode, symbol('autoSize'))
  shape.scaleMode = symbol('showAll')
  assert.equal(shape.scaleMode, symbol('showAll'))
  // Sprites take their member's, until they get their own:
  const window = sprite(1)
  window.member = member('draw window')
  assert.equal(window.scaleMode, symbol('autoSize'))
  window.scaleMode = symbol('exactFit')
  assert.equal(window.scaleMode, symbol('exactFit'))
  assert.equal(member('draw window').scaleMode, symbol('autoSize'))
})

test('draws members directly to the stage, as sprites tell', async () => {
  const player = await Player.load(new Movie(readMovie('playground')))
  const { member, sprite } = player.lingo
  assert.equal(member('draw window').directToStage, false)
  const shape = player.createObject(symbol('vectorShape'))
  assert.equal(shape.directToStage, false)
  // Sprites take their member's, until they get their own:
  const window = sprite(1)
  window.member = member('draw window')
  member('draw window').directToStage = 1
  assert.equal(window.directToStage, true)
  window.directToStage = 0
  assert.equal(window.directToStage, false)
  assert.equal(member('draw window').directToStage, true)
})

test('finds sprites under the mouse by channel, even drawn to the stage', async () => {
  const player = await Player.load(new Movie(readMovie('playground')))
  const { member, sprite, rollOver } = player.lingo
  for (const channel of [1, 2]) {
    sprite(channel).member = member('draw window')
    sprite(channel).rect = rect(0, 0, 200, 200)
  }
  sprite(1).directToStage = 1
  player.mouseLoc = [50, 50]
  assert.equal(rollOver(), 2)
})
