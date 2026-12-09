import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { decodeBitmap } from '../src/bitmaps.js'
import { getPalette } from '../src/palettes.js'
import { encodePng } from '../src/png.js'
import { readTestMovie } from './helpers/movies.js'
import { readPng } from './helpers/readPng.js'

const movie = new Movie(readTestMovie('bitmaps'))

function decodeMember(name) {
  return decodeBitmap(
    movie,
    movie.members.find(member => member.name === name)
  )
}

function getPixel({ width, rgba }, x, y) {
  const offset = (y * width + x) * 4
  return [...rgba.subarray(offset, offset + 4)]
}

// Measured in Director 8.5, copying them into 32-bit images: each bitmap's
// left half was filled black, its right half in 170 gray, which each depth
// keeps as it can. 16-bit keeps 168, and copies it as 173:
test('decodes bitmaps of all depths', () => {
  for (const [depth, gray] of [
    [1, [255, 255, 255]],
    [2, [170, 170, 170]],
    [4, [192, 192, 192]],
    [8, [160, 160, 164]],
    [16, [173, 173, 173]],
    [32, [170, 170, 170]]
  ]) {
    const decoded = decodeMember(`depth ${depth}`)
    assert.deepEqual(
      [getPixel(decoded, 1, 1), getPixel(decoded, 6, 1)],
      [
        [0, 0, 0, 255],
        [...gray, 255]
      ],
      `${depth}`
    )
  }
})

test('decodes 8-bit bitmaps in the built-in palettes', () => {
  // Grayscale is Director's palette -3, System Mac -1:
  for (const [name, id, color] of [
    ['grayscale', -3, [100, 100, 100]],
    ['system mac', -1, [255, 0, 0]]
  ]) {
    const member = movie.members.find(member => member.name === name)
    assert.deepEqual(member.palette, { castLib: -1, id })
    assert.deepEqual(getPixel(decodeBitmap(movie, member), 1, 1), [
      ...color,
      255
    ])
  }
})

test('System Mac palette', () => {
  const palette = getPalette(null, { id: -1 })
  const getColor = index => [...palette.subarray(index * 3, index * 3 + 3)]
  // A 6×6×6 cube from white, then ramps of red, green, blue and gray:
  assert.deepEqual(getColor(0), [255, 255, 255])
  assert.deepEqual(getColor(1), [255, 255, 204])
  assert.deepEqual(getColor(214), [0, 0, 51])
  assert.deepEqual(getColor(215), [238, 0, 0])
  assert.deepEqual(getColor(225), [0, 238, 0])
  assert.deepEqual(getColor(235), [0, 0, 238])
  assert.deepEqual(getColor(245), [238, 238, 238])
  assert.deepEqual(getColor(254), [17, 17, 17])
  assert.deepEqual(getColor(255), [0, 0, 0])
})

test('Web 216 palette', () => {
  const palette = getPalette(null, { id: -8 })
  const getColor = index => [...palette.subarray(index * 3, index * 3 + 3)]
  // The 6×6×6 cube from white to black, then black:
  assert.deepEqual(getColor(0), [255, 255, 255])
  assert.deepEqual(getColor(1), [255, 255, 204])
  assert.deepEqual(getColor(215), [0, 0, 0])
  assert.deepEqual(getColor(255), [0, 0, 0])
})

test('member palette', () => {
  // palette.bmp, imported with its palette, whose colours are (i, 255 - i,
  // 128), and a bitmap Lingo drew in it:
  const movie = new Movie(readTestMovie('settings'))
  const bitmaps = movie.members.filter(member => member.type === 'bitmap')
  assert.equal(bitmaps.length, 2)
  for (const bitmap of bitmaps) {
    assert.deepEqual(bitmap.palette, { castLib: -1, id: 2 })
    assert.equal(getPalette(movie, bitmap.palette).length, 768)
  }
  const decoded = decodeBitmap(
    movie,
    bitmaps.find(({ name }) => name === 'palette')
  )
  assert.deepEqual(getPixel(decoded, 0, 0), [10, 245, 128, 255])
  assert.deepEqual(getPixel(decoded, 7, 0), [200, 55, 128, 255])
})

test('empty bitmaps', () => {
  // Filled at runtime, as Vectorama's preview pictures are:
  assert.deepEqual(decodeMember('empty'), {
    width: 0,
    height: 0,
    rgba: new Uint8ClampedArray(0)
  })
})

test('reads alpha channels with their rows padded to even widths', () => {
  // The mask is 35 wide, half transparent at the left of its fifth row:
  const decoded = decodeMember('mask')
  assert.equal(decoded.width, 35)
  assert.deepEqual(
    [
      getPixel(decoded, 0, 4),
      getPixel(decoded, 20, 4),
      getPixel(decoded, 0, 5)
    ],
    [
      [0, 128, 255, 127],
      [0, 128, 255, 255],
      [0, 128, 255, 255]
    ]
  )
})

test('draws 32-bit bitmaps opaque unless they use their alpha', () => {
  // All transparent in its alpha, which it doesn't use:
  const member = movie.members.find(({ name }) => name === 'unused alpha')
  assert.equal(member.useAlpha, false)
  assert.deepEqual(
    getPixel(decodeBitmap(movie, member), 1, 1),
    [124, 194, 233, 255]
  )
  assert.equal(
    movie.members.find(({ name }) => name === 'mask').useAlpha,
    true
  )
})

test('png round trip', async () => {
  const decoded = decodeMember('mask')
  const png = readPng(await encodePng(decoded))
  assert.equal(png.width, decoded.width)
  assert.deepEqual(png.rgba, decoded.rgba)
})
