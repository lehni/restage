import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSegmentsPath, isInsideShape, readSwf } from '../src/swf.js'
import { mediaSwf, rectangleSwf } from './helpers/swf.js'

test('reads bitmaps and the shapes they fill', () => {
  const { characters } = readSwf(mediaSwf)
  const { width, height, rgba } = characters.get(1)
  assert.deepEqual(
    [width, height, [...rgba]],
    [
      2,
      2,
      [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255]
    ]
  )
  // Fills place bitmaps from their pixels into twips:
  const [{ bitmap }] = characters.get(2).fills
  assert.deepEqual(bitmap, {
    id: 1,
    matrix: [200, 0, 0, 200, 0, 0],
    isClipped: true
  })
})

test('reads gradient fills', () => {
  const [{ gradient }] = readSwf(mediaSwf).characters.get(3).fills
  assert.deepEqual(gradient, {
    type: 'linear',
    matrix: [40 / 1638.4, 0, 0, 40 / 1638.4, 40, 0],
    stops: [
      { ratio: 0, color: [255, 0, 0, 1] },
      { ratio: 1, color: [0, 0, 255, 1] }
    ]
  })
})

test('reads shapes and where frames place them', () => {
  const { rect, background, characters, frames } = readSwf(rectangleSwf)
  assert.deepEqual(rect, [0, 0, 20, 10])
  // Colours have alpha, opaque where the tags have none:
  assert.deepEqual(background, [255, 255, 255, 1])
  const { fills, lines } = characters.get(1)
  const path = 'M 2 2 L 18 2 L 18 8 L 2 8 L 2 2'
  assert.deepEqual(
    fills.map(({ color, segments }) => [color, getSegmentsPath(segments)]),
    [[[255, 0, 0, 1], path]]
  )
  assert.deepEqual(
    lines.map(({ color, width, segments }) => [
      color,
      width,
      getSegmentsPath(segments)
    ]),
    [[[0, 0, 0, 1], 1, path]]
  )
  assert.deepEqual(
    frames[0].commands.map(({ type, depth, id, matrix }) => [
      type,
      depth,
      id,
      matrix
    ]),
    [['place', 1, 1, [1, 0, 0, 1, 0, 0]]]
  )
})

test('tells the points on shapes', () => {
  const shape = readSwf(rectangleSwf).characters.get(1)
  assert.equal(isInsideShape(shape, 10, 5), true)
  // On the outline, just outside the fill:
  assert.equal(isInsideShape(shape, 18.3, 5), true)
  assert.equal(isInsideShape(shape, 1, 1), false)
})

test('reads fonts with their codes and advances', () => {
  const { codes, glyphs, advances } = readSwf(mediaSwf).characters.get(4)
  assert.deepEqual(
    codes,
    ['a', 'b'].map(char => char.charCodeAt(0))
  )
  assert.deepEqual(
    glyphs.map(glyph => glyph.length),
    [4, 4]
  )
  assert.deepEqual(advances, [25.6, 25.6])
})

test('reads text fields with the variables they show', () => {
  const { characters, frames } = readSwf(mediaSwf)
  const field = characters.get(5)
  assert.deepEqual(
    [field.variable, field.fontId, field.usesOutlines],
    ['output', 4, true]
  )
  assert.equal(frames.filter(({ actions }) => actions.length).length, 3)
})
