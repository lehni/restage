import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Container } from '../src/Container.js'
import { Movie } from '../src/Movie.js'
import { getView } from '../src/bytes.js'
import { inflate } from '../src/inflate.js'
import { publishMovie } from '../src/editMovie.js'
import {
  corpus,
  legoShockwavePublished,
  readMovie,
  rubikMx2004Published,
  rubikPublished
} from './corpus.js'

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

test('writes changed chunks at even offsets', async () => {
  // Lego's projector movie ends on an odd length, as Director left it:
  const container = new Container(readMovie('legoProjector'))
  assert.equal(container.bytes.length % 2, 1)
  const [{ index }] = container.getResources('CASt')
  const result = new Container(
    await container.replacePayloads(
      new Map([[index, container.getPayload(index)]])
    )
  )
  assert.equal(result.resources[index].offset % 2, 0)
  assert.deepEqual(result.getPayload(index), container.getPayload(index))
})

test('rejects other files', () => {
  assert.throws(
    () => new Container(new Uint8Array(16)),
    /Invalid Director file/
  )
})

test('publishes movies as Shockwave', async () => {
  // XFIR and RIFX:
  for (const key of ['legoProjector', 'rubik2005']) {
    const original = new Container(readMovie(key))
    const published = new Container(
      await publishMovie(new Movie(readMovie(key)))
    )
    assert.equal(published.codec, 'FGDM')
    assert.equal(published.isLittleEndian, original.isLittleEndian)
    // The initial load segment takes the memory map's place:
    assert.deepEqual(
      getTags(published, original.resources.length),
      original.resources.map(({ tag }) =>
        tag === 'mmap' ? 'ILS ' : droppedTags.includes(tag) ? undefined : tag
      )
    )
    for (const [index, resource] of published.resources.entries()) {
      if (resource && resource.tag !== 'ILS ') {
        const { payload } = resource
        const isScript = (
          resource.tag === 'CASt' &&
          getView(payload).getUint32(0) === 11
        )
        if (isScript) {
          assert.notDeepEqual(payload, original.getPayload(index))
        } else {
          assert.deepEqual(payload, original.getPayload(index), `${index}`)
        }
      }
    }
    assert.deepEqual(published.casts, original.casts)
    assert.deepEqual(published.memberRefByIndex, original.memberRefByIndex)
  }
})

test('plays published movies', async () => {
  for (const key of ['legoProjector', 'rubik2005']) {
    const original = new Movie(readMovie(key))
    const published = new Movie(await publishMovie(original))
    const getMembers = movie =>
      movie.members.map(({ name, type, slot, castLib }) => [
        name,
        type,
        slot,
        castLib
      ])
    assert.deepEqual(getMembers(published), getMembers(original))
    assert.equal(published.score.frames.length, original.score.frames.length)
    for (const member of published.members) {
      if (member.type === 'script') {
        assert.ok(member.source, `${key}: ${member.name}`)
      }
    }
  }
})

test('publishes movies as Director did', async () => {
  // The resources, and the initial load segment in Director's order:
  const director = new Container(
    new Uint8Array(readFileSync(legoShockwavePublished))
  )
  const published = new Container(
    await publishMovie(new Movie(readMovie('legoShockwave')))
  )
  assert.deepEqual(
    published.afterburner.segmentIds,
    director.afterburner.segmentIds
  )
  assert.deepEqual(
    getTags(published, director.resources.length),
    getTags(director, director.resources.length)
  )
  for (const [index, resource] of director.resources.entries()) {
    if (resource && resource.tag !== 'ILS ' && resource.tag !== 'CASt') {
      assert.deepEqual(published.getPayload(index), resource.payload)
    }
  }
  // Director also leaves out the members' edit info, which nothing reads:
  assert.deepEqual(
    new Movie(published.bytes).members,
    new Movie(director.bytes).members
  )
  // Fver and Fcdr, by Director 8 and MX 2004:
  for (const [key, file] of [
    ['rubik', rubikPublished],
    ['rubikMx2004', rubikMx2004Published]
  ]) {
    // The Fver section, and the Fcdr section inflated:
    const getHead = bytes => {
      let offset = 12
      const [versions, compressions] = ['Fver', 'Fcdr'].map(() => {
        let length = 0
        let byte
        let position = offset + 4
        do {
          byte = bytes[position++]
          length = length * 128 + (byte & 127)
        } while (byte & 128)
        offset = position + length
        return bytes.subarray(position, offset)
      })
      return [versions, inflate(compressions)]
    }
    assert.deepEqual(
      getHead(await publishMovie(new Movie(readMovie(key)))),
      getHead(new Uint8Array(readFileSync(file))),
      corpus[key]
    )
  }
})

// The tags of a movie's resources by index, empty where it has none:
function getTags(container, length) {
  return Array.from(
    { length },
    (_, index) => container.resources[index]?.tag
  )
}

const droppedTags = [
  'RIFX',
  'imap',
  'free',
  'junk',
  'Thum',
  'FCOL',
  'SCRF',
  'PUBL',
  'GRID',
  'ediM'
]
