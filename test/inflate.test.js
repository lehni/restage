import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { inflate } from '../src/inflate.js'

// Text compresses into dynamic blocks, a few bytes into a fixed one, and no
// compression stores them:
const text = new TextEncoder().encode(
  'Vectorama is a multiuser playground. '.repeat(200)
)
const noise = Uint8Array.from(
  { length: 70000 },
  (_, index) => (index * 7919 + (index >> 3) * 104729) & 255
)

test('inflates zlib data of every block type', () => {
  for (const [bytes, level] of [
    [text, 9],
    [new Uint8Array([1, 2, 3]), 9],
    [noise, 0],
    [noise, 6],
    [new Uint8Array(0), 6]
  ]) {
    assert.deepEqual(inflate(deflateSync(bytes, { level })), bytes)
  }
})
