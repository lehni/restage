import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import {
  getSegmentsPath,
  getStrokeWidth,
  isInsideShape,
  readSwf
} from '../src/swf.js'
import { help, readMovie } from './corpus.js'
import { rectangleSwf } from './helpers/swf.js'

const playground = new Movie(readMovie('playground'))

function readFlash(name) {
  return readSwf(playground.members.find(member => member.name === name).swf)
}

test('reads bitmaps and the shapes they fill', () => {
  const { characters } = readSwf(new Uint8Array(readFileSync(help)))
  const bitmaps = [...characters.values()].filter(
    ({ type }) => type === 'bitmap'
  )
  assert.equal(bitmaps.length, 25)
  for (const { width, height, rgba } of bitmaps) {
    assert.equal(rgba.length, width * height * 4)
  }
  const fills = [...characters.values()]
    .filter(({ type }) => type === 'shape')
    .flatMap(({ fills }) => fills)
    .filter(({ bitmap }) => bitmap)
  assert.ok(fills.length > 0)
  for (const { bitmap } of fills) {
    assert.equal(characters.get(bitmap.id).type, 'bitmap')
    assert.equal(bitmap.matrix.length, 6)
  }
})

test('reads gradient fills', () => {
  // The colour chooser's hue bar:
  const { fills } = readFlash('color chooser').characters.get(30)
  const { gradient } = fills.find(fill => fill.gradient)
  assert.equal(gradient.type, 'linear')
  assert.equal(gradient.matrix.length, 6)
  assert.ok(gradient.stops.length > 1)
  for (const { ratio, color } of gradient.stops) {
    assert.ok(ratio >= 0 && ratio <= 1)
    assert.equal(color.length, 4)
  }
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
  const font = [...readFlash('console').characters.values()].find(
    character => character.type === 'font'
  )
  // Vectorama's fonts map lower case codes to their capitals:
  const index = font.codes.indexOf('a'.charCodeAt(0))
  assert.ok(index >= 0)
  assert.ok(font.glyphs[index].length > 0)
  assert.ok(font.advances[index] > 0)
})

test('reads text fields with the variables they show', () => {
  const { characters, frames } = readFlash('console')
  const field = [...characters.values()].find(
    character => character.type === 'editText'
  )
  assert.equal(field.variable, 'output')
  assert.equal(characters.get(field.fontId).type, 'font')
  // Three frames have actions:
  assert.equal(frames.filter(({ actions }) => actions.length).length, 3)
})

test('draws strokes in half pixels as Flash does', () => {
  // As measured in Director 8.5, in twips: a pixel at least, and the next
  // half pixel from 0.4 past the last:
  const widths = [10, 27, 28, 37, 38, 48, 131].map(getStrokeWidth)
  assert.deepEqual(widths, [1, 1, 1.5, 1.5, 2, 2.5, 6.5])
})
