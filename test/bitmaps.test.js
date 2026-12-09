import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Movie } from '../src/Movie.js'
import { decodeBitmap } from '../src/bitmaps.js'
import { getPalette } from '../src/palettes.js'
import { encodePng } from '../src/png.js'
import { playgroundShockwave, pythonBitmaps, readMovie } from './corpus.js'
import { readPng } from './helpers/readPng.js'

// The manifest still lists cursor bitmaps whose PNGs were deleted as
// duplicates of assets/cursors, so only compare the ones that exist:
const manifest = JSON.parse(
  readFileSync(join(pythonBitmaps, 'manifest.json'), 'utf8')
).filter(entry => existsSync(join(pythonBitmaps, entry.file)))
const playground = new Movie(readMovie('playground'))

function getMemberByIndex(movie, index) {
  return movie.members.find(member => member.index === index)
}

function assertSameImage(movie, entry) {
  const member = getMemberByIndex(movie, entry.member)
  const decoded = decodeBitmap(movie, member)
  const expected = readPng(join(pythonBitmaps, entry.file))
  assert.equal(decoded.width, expected.width, entry.name)
  assert.equal(decoded.height, expected.height, entry.name)
  assert.deepEqual(decoded.rgba, expected.rgba, entry.name)
}

test('matches the Python bitmaps', () => {
  const entries = manifest.filter(entry => [1, 32].includes(entry.depth))
  assert.equal(entries.length, 14)
  // The Python tools read the padded alpha rows of odd widths unpadded:
  const misread = ['mask_top.png', 'mask_bottom.png']
  for (const entry of entries) {
    if (!misread.includes(entry.file)) {
      assertSameImage(playground, entry)
    }
  }
})

test('grayscale palette', () => {
  const entries = manifest.filter(entry => entry.depth === 8)
  assert.equal(entries.length, 22)
  for (const entry of entries) {
    const member = getMemberByIndex(playground, entry.member)
    // Grayscale is Director's palette -3, stored as -2:
    assert.deepEqual(member.palette, { castLib: -1, id: -3 })
    assertSameImage(playground, entry)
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
  const movie = new Movie(readMovie('legoProjector'))
  const bitmaps = movie.members.filter(
    member => member.type === 'bitmap' && member.depth === 8
  )
  assert.equal(bitmaps.length, 2)
  for (const bitmap of bitmaps) {
    assert.equal(bitmap.palette.id, 42)
    assert.equal(movie.getMember(42).type, 'palette')
    assert.equal(getPalette(movie, bitmap.palette).length, 768)
  }
})

test('all depths', () => {
  for (const key of ['legoProjector', 'rubik']) {
    const movie = new Movie(readMovie(key))
    const depths = new Set()
    for (const member of movie.members) {
      if (member.type === 'bitmap') {
        const { width, height, rgba } = decodeBitmap(movie, member)
        assert.equal(rgba.length, width * height * 4, member.name)
        depths.add(member.depth)
      }
    }
    assert.deepEqual(
      [...depths].sort((a, b) => a - b),
      key === 'rubik' ? [1, 8, 16, 32] : [1, 2, 4, 8, 32]
    )
  }
})

test('empty bitmaps', () => {
  // Filled at runtime, e.g. the history's preview pictures:
  const member = playground.getMember(223)
  assert.equal(member.name, 'picture preview')
  assert.deepEqual(decodeBitmap(playground, member), {
    width: 0,
    height: 0,
    rgba: new Uint8ClampedArray(0)
  })
})

test('reads alpha channels with their rows padded to even widths', () => {
  const member = playground.members.find(({ name }) => name === 'mask top')
  assert.equal(member.width, 535)
  const { rgba } = decodeBitmap(playground, member)
  // The mask starts to fade at the left of its fifth row:
  assert.equal(rgba[(4 * 535 + 0) * 4 + 3], 127)
})

test('draws 32-bit bitmaps opaque unless they use their alpha', () => {
  // The library's pale blue doesn't use its alpha, which is all transparent:
  const movie = new Movie(new Uint8Array(readFileSync(playgroundShockwave)))
  const member = movie.members.find(
    ({ name }) => name === 'library background color'
  )
  assert.equal(member.useAlpha, false)
  assert.deepEqual([...decodeBitmap(movie, member).rgba], [124, 194, 233, 255])
  // Rubik Maker's slider knob has every other row transparent in its alpha,
  // and draws white in Director 8.5:
  const rubik = new Movie(readMovie('rubik'))
  const knob = rubik.members.find(({ name }) => name === 'slider knob')
  assert.equal(knob.useAlpha, false)
  const { rgba } = decodeBitmap(rubik, knob)
  assert.deepEqual(
    [...rgba.slice((3 * 9 + 3) * 4, (3 * 9 + 4) * 4)],
    [255, 255, 255, 255]
  )
  // The playground's masks use theirs:
  assert.equal(
    playground.members.find(({ name }) => name === 'mask top').useAlpha,
    true
  )
})

test('png round trip', async () => {
  const member = playground.members.find(
    member => member.type === 'bitmap' && member.depth === 32
  )
  const decoded = decodeBitmap(playground, member)
  const png = readPng(await encodePng(decoded))
  assert.equal(png.width, decoded.width)
  assert.deepEqual(png.rgba, decoded.rgba)
})

test('draws 2-bit bitmaps in the four grays of Director', () => {
  // Director 8.5 paints the swatch of Lego's gray colour button in 170:
  const movie = new Movie(readMovie('legoProjector'))
  const member = movie.members.find(({ name }) => name === 'gray up')
  assert.equal(member.depth, 2)
  const { width, rgba } = decodeBitmap(movie, member)
  const center = (8 * width + 8) * 4
  assert.deepEqual([...rgba.subarray(center, center + 4)], [170, 170, 170, 255])
})
