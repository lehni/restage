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
import { readRifxTestMovie, readTestMovie } from './helpers/movies.js'

test('reads XFIR', () => {
  const container = new Container(readTestMovie('basic'))
  assert.equal(container.isLittleEndian, true)
  assert.equal(container.codec, 'MV93')
  assert.equal(container.casts[0].indexBySlot.size, 6)
})

test('reads all cast libraries', () => {
  const getCasts = name =>
    new Container(readTestMovie(name)).casts.map(
      ({ number, name, indexBySlot }) => [number, name, indexBySlot.size]
    )
  assert.deepEqual(getCasts('casts'), [
    [1, 'Internal', 1],
    [2, 'items', 1]
  ])
  assert.deepEqual(getCasts('player'), [[1, 'Internal', 25]])
})

test('locates every member', () => {
  for (const bytes of [readTestMovie('casts'), readRifxTestMovie('player')]) {
    const container = new Container(bytes)
    for (const { index } of container.getResources('CASt')) {
      assert.ok(container.memberRefByIndex.has(index), `${index}`)
    }
  }
})

test('reads RIFX like XFIR', () => {
  const rifx = new Container(readRifxTestMovie('player'))
  const xfir = new Container(readTestMovie('player'))
  assert.equal(rifx.isLittleEndian, false)
  assert.equal(rifx.codec, 'MV93')
  const tags = new Set(rifx.resources.map(resource => resource.tag))
  for (const tag of ['CASt', 'KEY*', 'CAS*', 'VWSC']) {
    assert.ok(tags.has(tag), `Missing tag '${tag}'`)
  }
  // The Mac's save holds the same cast slots as the Windows one:
  const getSlots = container =>
    container.casts.map(
      cast => [...cast.indexBySlot.keys()]
    )
  assert.deepEqual(getSlots(rifx), getSlots(xfir))
})

test('maps children', () => {
  // The text, the Flash member and the font of the player movie keep their
  // media in children:
  const container = new Container(readTestMovie('player'))
  const owners = container.getResources('CASt').filter(
    ({ index }) => container.getChild(index, 'XMED')
  )
  assert.ok(owners.length >= 3)
})

test('maps slots both ways', () => {
  const container = new Container(readTestMovie('casts'))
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
  // The player movie ends on an odd length, as Director left it:
  const container = new Container(readTestMovie('player'))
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

test('writes movies anew, without the resources it removes', () => {
  const container = new Container(readTestMovie('player'))
  const [{ index: member }] = container.getResources('CASt')
  const removed = [
    member,
    ...container.getChildren(member).map(({ index }) => index)
  ]
  const [{ index: order }] = container.getResources('Sord')
  const payload = container.getPayload(order).slice(0, 20)
  const result = new Container(
    container.rewrite(new Map([[order, payload]]), removed)
  )
  assert.deepEqual(result.getPayload(order), payload)
  // Removed resources become free entries and leave KEY*:
  for (const index of removed) {
    assert.equal(result.resources[index].tag, 'free')
  }
  assert.deepEqual(result.getChildren(member), [])
  // The others follow one another from the header on, so nothing else stays
  // in the file:
  const chunks = result.resources
    .slice(1)
    .filter(({ tag }) => tag !== 'free' && tag !== 'junk')
  assert.equal(
    chunks.reduce(
      (length, { payload }) => length + 8 + payload.length + payload.length % 2,
      12
    ),
    result.bytes.length
  )
  // The map, KEY* and what points to the map change, all else stays:
  const changed = [...container.resources.entries()]
    .filter(
      ([index, { tag }]) => (
        !removed.includes(index) &&
        index !== order &&
        !['RIFX', 'imap', 'mmap', 'KEY*'].includes(tag)
      )
    )
    .filter(
      ([index]) =>
        !Buffer.from(result.getPayload(index)).equals(
          container.getPayload(index)
        )
    )
  assert.deepEqual(changed, [])
})

test('adds members to the free slots of a cast', async () => {
  // XFIR and RIFX:
  for (const bytes of [readTestMovie('player'), readRifxTestMovie('player')]) {
    const container = new Container(bytes)
    const [cast] = container.casts
    const slots = [...cast.indexBySlot.keys()]
    const freeSlot = Array.from(
      { length: Math.max(...slots) + 1 },
      (_, i) => (cast.indexBySlot.get(i + 1) ? null : i + 1)
    ).find(slot => slot)
    const payload = container.getPayload(cast.indexBySlot.get(slots[0]))
    const media = new Uint8Array([1, 2, 3])
    const result = new Container(
      await container.replacePayloads(new Map(), {
        addedMembers: [
          { castLib: 1, payload, children: [{ tag: 'XMED', payload: media }] }
        ]
      })
    )
    const index = result.casts[0].indexBySlot.get(freeSlot)
    assert.equal(index, container.resources.length)
    assert.equal(result.resources[index].tag, 'CASt')
    assert.deepEqual(result.getPayload(index), payload)
    assert.deepEqual(result.getChild(index, 'XMED'), media)
    assert.deepEqual(
      result.resources.slice(0, index).map(({ tag }) => tag),
      container.resources.map(({ tag }) => tag)
    )
    // Director searches KEY* by owner:
    const owners = readKeyOwners(result)
    assert.deepEqual(
      owners,
      owners.toSorted((a, b) => a - b)
    )
    // Director loads the media of the members in Sord, which ends with the
    // new one as cast and slot number:
    assert.deepEqual(
      readMemberOrder(result),
      [...readMemberOrder(container), [1, freeSlot]]
    )
  }
})

test('grows the memory map, the keys and the cast as members need', async () => {
  const container = new Container(readTestMovie('player'))
  const [cast] = container.casts
  const payload = container.getPayload([...cast.indexBySlot.values()][0])
  const addedMembers = Array.from({ length: 1000 }, (_, i) => ({
    castLib: 1,
    payload,
    children: [{ tag: 'XMED', payload: new Uint8Array([i % 256]) }]
  }))
  const result = new Container(
    await container.replacePayloads(new Map(), { addedMembers })
  )
  const { indexBySlot } = result.casts[0]
  assert.equal(indexBySlot.size, cast.indexBySlot.size + 1000)
  const index = Math.max(...indexBySlot.values())
  assert.equal(index, container.resources.length + 1998)
  assert.deepEqual(result.getChild(index, 'XMED'), new Uint8Array([999 % 256]))
})

test('rejects other files', () => {
  assert.throws(
    () => new Container(new Uint8Array(16)),
    /Invalid Director file/
  )
})

test('publishes movies as Shockwave', async () => {
  // XFIR and RIFX:
  for (const bytes of [readTestMovie('player'), readRifxTestMovie('player')]) {
    const original = new Container(bytes)
    const published = new Container(await publishMovie(new Movie(bytes)))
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
  for (const bytes of [readTestMovie('player'), readRifxTestMovie('player')]) {
    const original = new Movie(bytes)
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
        assert.ok(member.source, member.name)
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

// KEY* lists u32 index, u32 owner and the tag after a header with the
// count at 8:
function readKeyOwners(container) {
  const keys = container.getFirst('KEY*')
  const view = getView(keys)
  const { isLittleEndian } = container
  return Array.from(
    { length: view.getUint32(8, isLittleEndian) },
    (_, i) => view.getUint32(16 + i * 12, isLittleEndian)
  )
}

// Sord lists u16 cast and u16 slot numbers after a header of 20 bytes,
// big-endian in both containers:
function readMemberOrder(container) {
  const order = container.getFirst('Sord')
  const view = getView(order)
  return Array.from({ length: view.getUint32(8) }, (_, i) => [
    view.getUint16(20 + i * 4),
    view.getUint16(22 + i * 4)
  ])
}
