import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { readTestMovie } from './helpers/movies.js'
import { rectangleSwf } from './helpers/swf.js'

test('extracts the Flash movies of members', () => {
  const movie = new Movie(readTestMovie('player'))
  const members = movie.members.filter(member => member.xtraName === 'flash')
  assert.deepEqual(
    members.map(({ name }) => name),
    ['rectangle', 'fixed']
  )
  for (const { name, swf } of members) {
    assert.deepEqual(swf, rectangleSwf, name)
  }
})

test('places Flash members by their rect and registration point', () => {
  // Measured in Director 8.5: the rectangle's regPoint is its centre:
  const movie = new Movie(readTestMovie('player'))
  const { rect, width, height, regPoint } = movie.members.find(
    member => member.name === 'rectangle'
  )
  assert.deepEqual(
    [rect, width, height, regPoint],
    [[0, 0, 20, 10], 20, 10, [10, 5]]
  )
})
