import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { parseScript } from '../src/lingo/parse.js'
import {
  historyShockwave,
  playgroundShockwave,
  readMovie,
  rubik3d2
} from './corpus.js'
import { readRifxTestMovie, readTestMovie } from './helpers/movies.js'

// The movies Director made for the tests:
const generated = [
  'basic', 'player', 'casts', 'bitmaps', 'settings', 'spans', 'scripts',
  'scripts-7', 'scripts-8', 'scripts-mx'
]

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

test('reads the movies Director 8.5 made for the tests', () => {
  const movie = new Movie(readTestMovie('basic'))
  assert.deepEqual(
    movie.members.map(({ slot, type, name, xtraName, scriptType }) => [
      slot,
      xtraName || type,
      name,
      scriptType
    ]),
    [
      [1, 'bitmap', 'box', undefined],
      [2, 'text', 'label', undefined],
      [3, 'shape', 'dot', undefined],
      [4, 'script', 'start', 'movie'],
      [5, 'script', 'clicker', 'score'],
      [6, 'script', 'loop', 'score']
    ]
  )
  // The box moves from the first frame to the second, which loops:
  const { frames } = movie.score
  assert.deepEqual(
    frames.map(({ sprites: [box] }) => box.loc),
    [
      [100, 100],
      [140, 100]
    ]
  )
  assert.deepEqual(frames[1].script.member, { castLib: 1, slot: 6 })
})

test('reads the stage and the palette of movies', () => {
  const { config } = new Movie(readTestMovie('settings'))
  assert.deepEqual([config.stageWidth, config.stageHeight], [400, 300])
  assert.deepEqual(config.stageColor, [153, 51, 0])
  // System - Mac, where new movies use System - Win:
  assert.deepEqual(config.defaultPalette, { castLib: -1, id: -1 })
  const { config: basic } = new Movie(readTestMovie('basic'))
  assert.deepEqual(basic.stageColor, [255, 255, 255])
  assert.deepEqual(basic.defaultPalette, { castLib: -1, id: -102 })
})

test('members by cast library', () => {
  const movie = new Movie(readTestMovie('casts'))
  const items = movie.members.filter(member => member.castLib === 2)
  assert.deepEqual(
    items.map(({ name }) => name),
    ['item']
  )
  for (const member of items) {
    assert.equal(movie.getMember(member.slot, 2), member)
  }
  assert.equal(
    new Movie(readTestMovie('settings')).getMember(2).type,
    'palette'
  )
})

test('palette ids', () => {
  // Bitmaps hold Director's ids of built-in palettes, not the stored ones:
  const ids = new Movie(readTestMovie('bitmaps')).members
    .filter(({ type }) => type === 'bitmap')
    .map(({ palette }) => palette.id)
  assert.deepEqual(
    [...new Set(ids)].sort((a, b) => a - b),
    [-102, -3, -1]
  )
})

test('xtra names', () => {
  assert.deepEqual(
    countXtraNames(new Movie(readTestMovie('player'))),
    { text: 2, flash: 2, vectorShape: 1, font: 1 }
  )
})

test('reads the sources of scripts', () => {
  for (const key of generated) {
    const { members } = new Movie(readTestMovie(key))
    for (const member of members.filter(({ type }) => type === 'script')) {
      assert.ok(member.source, `Empty script '${member.name}' in ${key}`)
    }
  }
})

test('RIFX matches XFIR', () => {
  // The same members and settings, apart from their resource indices and raw
  // bytes:
  const getMembers = movie =>
    movie.members.map(({ index, raw, ...member }) => member)
  const rifx = new Movie(readRifxTestMovie('player'))
  const xfir = new Movie(readTestMovie('player'))
  assert.deepEqual(rifx.config, xfir.config)
  assert.deepEqual(getMembers(rifx), getMembers(xfir))
})

test('decodes every member', () => {
  for (const key of generated) {
    const movie = new Movie(readTestMovie(key))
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

test('decodes fields with their box and style runs', () => {
  const field = getMemberByName(new Movie(readTestMovie('player')), 'list')
  assert.equal(field.text, ' none\r kitchen\r office')
  assert.deepEqual(field.runs, [
    {
      position: 0,
      font: 'Arial',
      size: 9,
      color: [0, 0, 0],
      bold: false,
      italic: false,
      underline: false
    }
  ])
  // The box as stored, which Director fits to the text as it plays:
  assert.deepEqual(field.rect, [0, 0, 200, 20])
  assert.deepEqual(
    [field.border, field.margin, field.boxDropShadow, field.boxType],
    [1, 2, 0, 'adjust']
  )
  assert.deepEqual(field.paragraphs[0].alignment, 'center')
  assert.deepEqual(field.bgColor, [255, 255, 255])
})

test('decodes buttons as fields with their type', () => {
  const button = getMemberByName(new Movie(readTestMovie('player')), 'check')
  assert.equal(button.text, 'check')
  assert.equal(button.buttonType, 'checkBox')
  assert.equal(button.hilite, false)
})

test('decodes sounds as their samples', () => {
  const sound = getMemberByName(new Movie(readTestMovie('player')), 'sound1')
  const { sampleRate, sampleSize, channelCount, samples } = sound
  assert.deepEqual([sampleRate, sampleSize, channelCount], [22050, 16, 1])
  assert.equal(samples.length, 1)
  // The 2205 samples of sound1.wav, 0 and 1000 first:
  assert.equal(samples[0].length, 2205)
  assert.deepEqual([...samples[0].slice(0, 2)], [0, 1000 / 32768])
})

test('reads text as MacRoman', () => {
  // Director stores ™ and ¬ in MacRoman, also on Windows:
  const signs = getMemberByName(new Movie(readTestMovie('settings')), 'signs')
  assert.equal(signs.source, '-- ™ and ¬\non signs\nend')
})

test('reads the frame rate', () => {
  assert.equal(new Movie(readTestMovie('settings')).config.frameRate, 12)
  assert.equal(new Movie(readTestMovie('basic')).config.frameRate, 30)
})

test('leaves out what Shockwave movies drop, as thumbnails', () => {
  const { container } = new Movie(
    new Uint8Array(readFileSync(playgroundShockwave))
  )
  for (const children of container.childrenByOwner.values()) {
    for (const { index } of children) {
      assert.ok(container.resources[index], index)
    }
  }
})

test('decompiles the scripts of Shockwave movies', () => {
  // The published history is older than its source, which added to some
  // handlers since, so they only share their names:
  const getHandlerNames = ({ source }) =>
    parseScript(source).handlers.map(({ name }) => name.toLowerCase())
  const movie = new Movie(new Uint8Array(readFileSync(historyShockwave)))
  const scripts = getMovie('history').members.filter(
    ({ type }) => type === 'script'
  )
  for (const script of scripts) {
    const member = movie.members.find(({ name }) => name === script.name)
    assert.deepEqual(getHandlerNames(member), getHandlerNames(script))
  }
})

test('runs the compiled form of sources that do not parse', () => {
  const movie = new Movie(new Uint8Array(readFileSync(rubik3d2)))
  for (const member of movie.members) {
    if (member.type === 'script') {
      assert.doesNotThrow(() => parseScript(member.source), member.name)
    }
  }
})

test('reads Shockwave movies', () => {
  const movie = new Movie(new Uint8Array(readFileSync(historyShockwave)))
  const getNames = ({ members }) =>
    members.map(({ name, type }) => [name, type])
  assert.deepEqual(getNames(movie), getNames(getMovie('history')))
})

test('reads the compressed sounds of Shockwave movies', () => {
  const movie = new Movie(new Uint8Array(readFileSync(playgroundShockwave)))
  const sounds = movie.members.filter(({ type }) => type === 'sound')
  assert.equal(sounds.length, 4)
  for (const { mp3 } of sounds) {
    // Each starts with an MPEG-1 Layer III frame:
    assert.deepEqual([...mp3.subarray(0, 2)], [0xff, 0xfb])
  }
})
