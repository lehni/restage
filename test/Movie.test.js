import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { parseScript } from '../src/lingo/parse.js'
import {
  corpus,
  historyShockwave,
  playgroundShockwave,
  readMovie,
  rubik3d2
} from './corpus.js'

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
  const movie = new Movie(
    new Uint8Array(readFileSync(new URL('movies/basic.dir', import.meta.url)))
  )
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
  // System - Win, but System - Mac and Web 216 in the 1999 features:
  const palettes = { autobahn: -8, playDesign: -1 }
  for (const key of Object.keys(corpus)) {
    assert.deepEqual(
      getMovie(key).config.defaultPalette,
      { castLib: -1, id: palettes[key] ?? -102 },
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
  // The re-saves record the version of Director that saved them:
  const getConfig = ({ config: { directorVersion, ...config } }) => config
  for (const [rifx, xfir] of [
    ['legoMx2004', 'legoProjector'],
    ['rubikMx2004', 'rubik']
  ]) {
    assert.deepEqual(getConfig(getMovie(rifx)), getConfig(getMovie(xfir)))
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

test('decodes fields with their box and style runs', () => {
  const field = getMemberByName(getMovie('playDesign'), 'background list')
  assert.equal(field.text, ' none\r kitchen\r office\r house\r')
  assert.deepEqual(field.runs, [
    {
      position: 0,
      font: 'Andale Mono *',
      size: 10,
      color: [0, 0, 0],
      bold: false,
      italic: false,
      underline: false
    }
  ])
  assert.deepEqual(field.rect, [0, 0, 71, 13])
  assert.deepEqual(
    [field.border, field.margin, field.boxDropShadow, field.boxType],
    [1, 2, 0, 'fixed']
  )
  assert.deepEqual(field.paragraphs[0].alignment, 'left')
  assert.deepEqual(field.bgColor, [255, 255, 255])
})

test('decodes buttons as fields with their type', () => {
  const button = getMemberByName(getMovie('playDesign'), 'rotate check')
  assert.equal(button.text, 'rotate')
  assert.deepEqual(button.rect, [0, 0, 43, 12])
  assert.equal(button.buttonType, 'checkBox')
  assert.equal(button.hilite, false)
})

test('decodes sounds as their samples', () => {
  const movie = new Movie(readMovie('playground'))
  const sound = movie.members.find(member => member.name === 'sound delete')
  const { sampleRate, sampleSize, channelCount, samples } = sound
  assert.deepEqual([sampleRate, sampleSize, channelCount], [44100, 16, 1])
  assert.equal(samples.length, 1)
  assert.equal(samples[0].length, 1411)
  // 16-bit big-endian, 0x7444 and 0x6ad6 first:
  assert.deepEqual(
    [...samples[0].slice(0, 2)],
    [0x7444 / 32768, 0x6ad6 / 32768]
  )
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
