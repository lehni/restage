import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { corpus, readMovie } from './corpus.js'

const movies = {}

function getMovie(key) {
  return (movies[key] ||= new Movie(readMovie(key)))
}

function getMemberByName(movie, name) {
  return movie.members.find(member => member.name === name)
}

function countXtraNames(movie) {
  const counts = {}
  for (const { xtraName } of movie.members) {
    if (xtraName) {
      counts[xtraName] = (counts[xtraName] || 0) + 1
    }
  }
  return counts
}

test('playground', () => {
  const movie = getMovie('playground')
  assert.equal(movie.members.filter(member => member.castLib === 1).length, 162)
  assert.equal(movie.config.stageWidth, 780)
  assert.equal(movie.config.stageHeight, 540)
  const behavior = getMemberByName(movie, 'playground behavior')
  assert.equal(behavior.type, 'script')
  assert.equal(behavior.scriptType, 'score')
  assert.match(behavior.source, /on beginSprite/)
  const objectFrame = getMemberByName(movie, 'object frame')
  assert.equal(objectFrame.type, 'shape')
  assert.equal(objectFrame.foreColor, 85)
  assert.equal(getMemberByName(movie, 'modal frame').foreColor, 255)
  const handle = getMemberByName(movie, 'scroll handle')
  assert.equal(handle.type, 'bitmap')
  assert.deepEqual([handle.width, handle.height], [11, 9])
})

test('members by cast library', () => {
  const movie = getMovie('legoProjector')
  const scripts = movie.members.filter(member => member.castLib === 2)
  assert.equal(scripts.length, 22)
  for (const member of scripts) {
    assert.equal(movie.getMember(member.slot, 2), member)
  }
  assert.equal(movie.getMember(42).type, 'palette')
})

test('stage colour and default palette', () => {
  assert.deepEqual(getMovie('legoProjector').config.stageColor, [255, 255, 255])
  assert.deepEqual(getMovie('rubik').config.stageColor, [153, 153, 153])
  for (const key of Object.keys(corpus)) {
    assert.deepEqual(
      getMovie(key).config.defaultPalette,
      { castLib: -1, id: -102 },
      key
    )
  }
})

test('palette ids', () => {
  // Bitmaps hold Director's ids of built-in palettes, not the stored ones:
  const ids = new Set()
  for (const key of Object.keys(corpus)) {
    for (const { type, palette } of getMovie(key).members) {
      if (type === 'bitmap' && palette?.id < 0) {
        ids.add(palette.id)
      }
    }
  }
  assert.deepEqual(
    [...ids].sort((a, b) => a - b),
    [-102, -3, -1]
  )
})

test('xtra names', () => {
  assert.deepEqual(
    countXtraNames(getMovie('playground')),
    { flash: 14, vectorShape: 13, text: 23, font: 2 }
  )
  assert.deepEqual(
    countXtraNames(getMovie('legoFlash')),
    { flash: 30, text: 13 }
  )
  assert.deepEqual(
    countXtraNames(getMovie('rubik')),
    { vectorShape: 33, text: 13, font: 1 }
  )
})

test('lego and rubik', () => {
  for (const key of ['legoProjector', 'rubik']) {
    const { config, members } = getMovie(key)
    assert.deepEqual([config.stageWidth, config.stageHeight], [640, 480])
    for (const member of members.filter(member => member.type === 'script')) {
      assert.ok(member.source, `Empty script '${member.name}' in ${key}`)
    }
  }
  const countScripts = key =>
    getMovie(key).members.filter(
      member => member.type === 'script'
    ).length
  assert.equal(countScripts('legoShockwave'), 10)
  assert.equal(countScripts('rubikShockwave'), 12)
})

test('RIFX matches XFIR', () => {
  // The MX 2004 re-saves hold the same members as the 2001 originals, apart
  // from their resource indices and raw bytes. Text members were saved anew
  // by the newer text Xtra, with other layouts and a tab less in Rubik's AI
  // template, so these keep only their names:
  const getMembers = movie =>
    movie.members.map(({ index, raw, swf, ...member }) =>
      member.xtraName === 'text' ? { name: member.name } : member
    )
  for (const [rifx, xfir] of [
    ['legoMx2004', 'legoProjector'],
    ['rubikMx2004', 'rubik']
  ]) {
    assert.deepEqual(getMovie(rifx).config, getMovie(xfir).config)
    assert.deepEqual(getMembers(getMovie(rifx)), getMembers(getMovie(xfir)))
  }
})

test('decodes every member', () => {
  for (const key of [
    'playground', 'history', 'legoProjector', 'legoFlash', 'legoShockwave',
    'rubik', 'rubikShockwave', 'legoMx2004', 'rubikMx2004'
  ]) {
    const movie = getMovie(key)
    const castResources = movie.container.getResources('CASt')
    assert.equal(movie.members.length, castResources.length, key)
    for (const member of movie.members) {
      assert.notEqual(member.type, 'unknown', key)
      for (const [name, value] of Object.entries(member)) {
        assert.notEqual(value, undefined, `${key}: ${member.name}.${name}`)
      }
    }
  }
})

test('reads text as MacRoman', () => {
  const getSources = key =>
    getMovie(key)
      .members.filter(member => member.type === 'script')
      .map(member => member.source)
  const lego = getSources('legoProjector')
  assert.ok(lego.some(source => source.includes('[¬')))
  for (const key of Object.keys(corpus)) {
    assert.ok(
      getSources(key).every(source => !source.includes('Â')),
      key
    )
  }
  assert.ok(getSources('rubik').some(source => source.includes('™')))
})

test('reads the frame rate', () => {
  assert.equal(new Movie(readMovie('legoProjector')).config.frameRate, 100)
  assert.equal(new Movie(readMovie('playground')).config.frameRate, 60)
})
