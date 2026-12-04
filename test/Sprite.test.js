import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { float } from '../src/lingo/values.js'
import { readMovie } from './corpus.js'

test('rounds locZ to whole layers', () => {
  const player = new Player(new Movie(readMovie('legoEps')))
  const sprite = player.getSprite(5)
  sprite.locZ = float(-1234.56)
  assert.equal(sprite.locZ, -1235)
  sprite.locZ = 2.4
  assert.equal(sprite.locZ, 2)
})
