import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { float, point } from '../src/lingo/values.js'
import { replaceAsset } from '../src/editMovie.js'
import { readMovie } from './corpus.js'
import { rectangleSwf } from './helpers/swf.js'

test('rounds locZ to whole layers', () => {
  const player = new Player(new Movie(readMovie('legoEps')))
  const sprite = player.getSprite(5)
  sprite.locZ = float(-1234.56)
  assert.equal(sprite.locZ, -1235)
  sprite.locZ = 2.4
  assert.equal(sprite.locZ, 2)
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

test('hits Flash sprites on their shapes', async () => {
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(replaceAsset(target, 'am black 1', rectangleSwf))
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
})
