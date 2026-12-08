import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeGif } from '../src/gif.js'
import { decodeGif } from './helpers/gif.js'

function createImage(width, height, getColor) {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let index = 0; index < width * height; index++) {
    rgba.set([...getColor(index), 255], index * 4)
  }
  return { width, height, rgba }
}

test('writes images as GIFs with their colours', () => {
  // Enough pixels and colours to grow the codes to 12 bits and start over:
  const image = createImage(300, 200, index => {
    const value = (index * 7919) % 200
    return [value, value, 255 - value]
  })
  const gif = decodeGif(encodeGif(image))
  assert.deepEqual([gif.width, gif.height], [300, 200])
  assert.equal(gif.trailer, 0x3b)
  for (const index of [0, 1, 299, 300, 59999]) {
    const color = gif.palette.subarray(
      gif.indexes[index] * 3,
      gif.indexes[index] * 3 + 3
    )
    assert.deepEqual(
      [...color],
      [...image.rgba.subarray(index * 4, index * 4 + 3)]
    )
  }
  assert.equal(gif.indexes.length, 60000)
})

test('writes images of few colours with small palettes', () => {
  const image = createImage(4, 1, index =>
    index % 2 ? [0, 0, 0] : [255, 255, 255]
  )
  const gif = decodeGif(encodeGif(image))
  assert.equal(gif.palette.length, 2 * 3)
  assert.deepEqual(gif.indexes, [0, 1, 0, 1])
})

test('refuses images of more colours than GIFs have', () => {
  const image = createImage(257, 1, index => [index % 256, index >> 8, 0])
  assert.throws(() => encodeGif(image), /Unable to write 257 colours as GIF/)
})
