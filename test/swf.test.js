import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSegmentsPath, isInsideShapes, readSwf } from '../src/swf.js'
import { rectangleSwf } from './helpers/swf.js'

test('reads the shapes of the first frame', () => {
  const { rect, background, shapes } = readSwf(rectangleSwf)
  assert.deepEqual(rect, [0, 0, 20, 10])
  assert.deepEqual(background, [255, 255, 255])
  const [{ fills, lines }] = shapes
  const path = 'M 2 2 L 18 2 L 18 8 L 2 8 L 2 2'
  assert.deepEqual(
    fills.map(({ color, segments }) => [color, getSegmentsPath(segments)]),
    [[[255, 0, 0], path]]
  )
  assert.deepEqual(
    lines.map(({ color, width, segments }) => [
      color,
      width,
      getSegmentsPath(segments)
    ]),
    [[[0, 0, 0], 1, path]]
  )
})

test('tells the points on shapes', () => {
  const { shapes } = readSwf(rectangleSwf)
  assert.equal(isInsideShapes(shapes, 10, 5), true)
  // On the outline, just outside the fill:
  assert.equal(isInsideShapes(shapes, 18.3, 5), true)
  assert.equal(isInsideShapes(shapes, 1, 1), false)
})
