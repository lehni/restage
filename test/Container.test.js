import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from '../src/Container.js'
import { readMovie } from './corpus.js'

test('reads XFIR', () => {
  const container = new Container(readMovie('playground'))
  assert.equal(container.isLittleEndian, true)
  assert.equal(container.codec, 'MV93')
  assert.equal(container.casts[0].indexBySlot.size, 162)
})

test('reads all cast libraries', () => {
  const getCasts = key =>
    new Container(readMovie(key)).casts.map(
      ({ number, name, indexBySlot }) => [number, name, indexBySlot.size]
    )
  assert.deepEqual(getCasts('playground'), [
    [1, 'internal', 162],
    [2, 'items', 2]
  ])
  assert.deepEqual(getCasts('legoProjector'), [
    [1, 'General', 61],
    [2, 'Scripts', 22]
  ])
  assert.deepEqual(getCasts('rubik'), [
    [1, 'Internal', 75],
    [2, 'shapes', 32]
  ])
})

test('locates every member', () => {
  for (const key of ['playground', 'legoProjector', 'rubik', 'rubikMx2004']) {
    const container = new Container(readMovie(key))
    for (const { index } of container.getResources('CASt')) {
      assert.ok(container.memberRefByIndex.has(index), `${key}: ${index}`)
    }
  }
})

test('reads RIFX like XFIR', () => {
  const rifx = new Container(readMovie('legoMx2004'))
  const xfir = new Container(readMovie('legoProjector'))
  assert.equal(rifx.isLittleEndian, false)
  assert.equal(rifx.codec, 'MV93')
  const tags = new Set(rifx.resources.map(resource => resource.tag))
  for (const tag of ['CASt', 'KEY*', 'CAS*', 'VWSC']) {
    assert.ok(tags.has(tag), `Missing tag '${tag}'`)
  }
  // The MX 2004 re-save holds the same cast slots as the 2001 original:
  const getSlots = container =>
    container.casts.map(
      cast => [...cast.indexBySlot.keys()]
    )
  assert.deepEqual(getSlots(rifx), getSlots(xfir))
})

test('maps children', () => {
  const container = new Container(readMovie('playground'))
  const owners = container.getResources('CASt').filter(
    ({ index }) => container.getChild(index, 'XMED')
  )
  assert.ok(owners.length >= 14)
})

test('maps slots both ways', () => {
  const container = new Container(readMovie('rubik'))
  for (const { number, indexBySlot } of container.casts) {
    for (const [slot, index] of indexBySlot) {
      assert.deepEqual(container.memberRefByIndex.get(index), {
        castLib: number,
        slot
      })
      assert.equal(container.resources[index].tag, 'CASt')
    }
  }
})

test('rejects other files', () => {
  assert.throws(
    () => new Container(new Uint8Array(16)),
    /Invalid Director file/
  )
})
