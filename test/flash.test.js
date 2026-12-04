import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { readMovie } from './corpus.js'

for (const [key, count] of [['playground', 14], ['legoFlash', 30]]) {
  test(`extracts the Flash movies of ${key}`, t => {
    const movie = new Movie(readMovie(key))
    const members = movie.members.filter(member => member.xtraName === 'flash')
    assert.equal(members.length, count)
    const versions = new Set()
    for (const { name, swf } of members) {
      const signature = String.fromCharCode(...swf.subarray(0, 3))
      assert.ok(['FWS', 'CWS'].includes(signature), name)
      if (signature === 'FWS') {
        // The header's file length is little-endian, as in all SWFs:
        const view = new DataView(swf.buffer, swf.byteOffset, swf.length)
        assert.equal(view.getUint32(4, true), swf.length, name)
      }
      versions.add(swf[3])
    }
    t.diagnostic(`SWF versions: ${[...versions].sort().join(', ')}`)
  })
}

test('places Flash members by their rect and registration point', () => {
  const movie = new Movie(readMovie('legoFlash'))
  const { rect, width, height, regPoint } = movie.members.find(
    member => member.name === 'am black 1'
  )
  assert.deepEqual(
    [rect, width, height, regPoint],
    [[0, 0, 29, 34], 29, 34, [0, 32]]
  )
})
