import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { corpus, readMovie } from './corpus.js'

const movies = {}

function getMovie(key) {
  return (movies[key] ||= new Movie(readMovie(key)))
}

function getFrame(key, number) {
  return getMovie(key).score.frames[number - 1]
}

function getMemberName(key, memberRef) {
  return (
    memberRef &&
    getMovie(key).getMember(memberRef.slot, memberRef.castLib).name
  )
}

test('decodes every frame', () => {
  const frameCounts = {
    playground: 20,
    history: 11,
    legoProjector: 10,
    legoFlash: 10,
    legoShockwave: 10,
    rubik: 39,
    rubikShockwave: 39,
    legoMx2004: 10,
    rubikMx2004: 39,
    rubik2005: 39,
    legoEps: 10,
    fever: 10,
    autobahn: 80,
    playDesign: 28
  }
  assert.deepEqual(Object.keys(frameCounts), Object.keys(corpus))
  for (const [key, count] of Object.entries(frameCounts)) {
    assert.equal(getMovie(key).score.frames.length, count, key)
  }
  const channelCounts = {
    playground: 220,
    history: 500,
    legoProjector: 1000,
    legoShockwave: 500,
    rubik: 1000
  }
  for (const [key, count] of Object.entries(channelCounts)) {
    assert.equal(getMovie(key).score.channelCount, count, key)
  }
})

test('reads frame scripts', () => {
  assert.equal(getFrame('playground', 1).script, null)
  for (const number of [10, 20]) {
    const { script } = getFrame('playground', number)
    assert.equal(getMemberName('playground', script.member), 'two frames loop')
  }
  for (const { script } of getMovie('legoProjector').score.frames) {
    assert.deepEqual(script.member, { castLib: 2, slot: 10 })
    assert.equal(getMemberName('legoProjector', script.member), 'Frame Script')
  }
  for (const { script } of getMovie('rubik').score.frames) {
    assert.equal(script, null)
  }
})

test('reads the palette channel', () => {
  assert.equal(getFrame('history', 1).palette, null)
  assert.deepEqual(getFrame('history', 3).palette, { castLib: -1, id: -3 })
  assert.deepEqual(getFrame('history', 11).palette, { castLib: -1, id: -102 })
})

test('reads tempo, transitions and sounds', () => {
  for (const key of Object.keys(corpus)) {
    for (const frame of getMovie(key).score.frames) {
      assert.equal(frame.tempo, 0, key)
      assert.equal(frame.transition, null, key)
      assert.deepEqual(frame.sounds, [null, null], key)
    }
  }
})

function getSprite(key, frameNumber, channel) {
  return getFrame(key, frameNumber).sprites.find(
    sprite => sprite.channel === channel
  )
}

function getSpan(key, id) {
  return getMovie(key).score.spans.find(span => span.id === id)
}

function getBehaviors(key, channel) {
  const span = getSpan(key, getSprite(key, 1, channel).span)
  return span.behaviors.map(({ member, parameters }) => [
    getMemberName(key, member),
    parameters
  ])
}

test('reads the sprites of a frame', () => {
  const { sprites } = getFrame('playground', 1)
  assert.equal(sprites.length, 84)
  assert.equal(sprites[0].channel, 1)
  assert.equal(sprites.at(-1).channel, 217)
  const sprite = getSprite('playground', 1, 198)
  assert.equal(getMemberName('playground', sprite.member), 'login window')
  assert.deepEqual(sprite.loc, [272, 154])
  assert.deepEqual([sprite.width, sprite.height], [284, 241])
  assert.equal(sprite.ink, 8)
  assert.equal(sprite.blend, 100)
})

test('carries channels over from frame to frame', () => {
  const span = getSpan('playground', getSprite('playground', 1, 1).span)
  assert.deepEqual([span.startFrame, span.endFrame], [1, 1])
  assert.equal(getSprite('playground', 2, 1), undefined)
  assert.equal(getFrame('playground', 2).sprites.length, 83)
  assert.equal(getFrame('playground', 20).sprites.length, 107)
})

test('attaches behaviours with their parameters', () => {
  assert.deepEqual(getBehaviors('playground', 198), [
    ['window behavior', '[#pNumSprites: 12, #pInitLoc: point(248, 154)]'],
    ['login window behavior', null]
  ])
  assert.deepEqual(getBehaviors('playground', 205), [
    ['window button behavior', '[#pType: #enterPlayground]']
  ])
  assert.deepEqual(getBehaviors('legoProjector', 963), [
    ['Drag Scroll Handle', '[#pObject: "gScrollField"]']
  ])
})

test('gives the script channel its span', () => {
  const { script } = getFrame('legoProjector', 1)
  const span = getSpan('legoProjector', script.span)
  assert.deepEqual(
    [span.channel, span.startFrame, span.endFrame],
    [0, 1, 10]
  )
  assert.deepEqual(span.behaviors, [
    { member: { castLib: 2, slot: 10 }, parameters: null }
  ])
})

test('covers each sprite by its span', () => {
  for (const key of Object.keys(corpus)) {
    const { score } = getMovie(key)
    for (const [index, frame] of score.frames.entries()) {
      const number = index + 1
      const channels = frame.sprites.map(({ channel, span }) => [channel, span])
      if (frame.script) {
        channels.push([0, frame.script.span])
      }
      for (const [channel, id] of channels) {
        const span = getSpan(key, id)
        assert.ok(span, `${key}: no span ${id}`)
        assert.equal(span.channel, channel, key)
        assert.ok(
          span.startFrame <= number && number <= span.endFrame,
          `${key}: frame ${number} outside span ${id}`
        )
      }
    }
  }
})

test('reads colours, rotation and flips', () => {
  const lego = 'legoProjector'
  assert.equal(getMemberName(lego, getSprite(lego, 1, 968).member), 'Logo')
  assert.deepEqual(getSprite(lego, 1, 968).foreColor, [255, 0, 0])
  assert.deepEqual(getSprite(lego, 1, 961).backColor, [255, 255, 255])
  for (const channel of [991, 992, 996, 997]) {
    assert.equal(getSprite(lego, 1, channel).rotation, -90)
  }
  for (const channel of [967, 997]) {
    assert.equal(getSprite(lego, 1, channel).flipV, true)
  }
  for (const channel of [28, 29, 31, 32]) {
    const sprite = getSprite('rubik', 1, channel)
    assert.equal(getMemberName('rubik', sprite.member), 'iso line')
    assert.equal(sprite.flipH, true)
  }
  const knob = getSprite('rubik', 1, 46)
  assert.equal(getMemberName('rubik', knob.member), 'slider knob')
  assert.equal(knob.rotation, -90)
  assert.equal(getSprite('playground', 1, 198).foreColor, 255)
})

test('reads line sizes as Director gives them', () => {
  // Stored as the line size plus one; Lego's frames are 1 pixel wide:
  const sprite = getSprite('legoEps', 1, 490)
  assert.equal(getMemberName('legoEps', sprite.member), 'region')
  assert.equal(sprite.lineSize, 1)
  assert.equal(
    getMovie('legoEps').getMember(sprite.member.slot, sprite.member.castLib)
      .lineSize,
    1
  )
  assert.equal(getSprite('legoEps', 1, 468).lineSize, 0)
})

test('decodes XFIR and RIFX saves alike', () => {
  // Span ids differ between saves, so we number them by first appearance:
  const getScore = key => {
    const { score } = getMovie(key)
    const numbers = new Map()
    const renumber = id => {
      if (!numbers.has(id)) {
        numbers.set(id, numbers.size + 1)
      }
      return numbers.get(id)
    }
    const frames = score.frames.map(frame => ({
      ...frame,
      script: frame.script && {
        ...frame.script,
        span: renumber(frame.script.span)
      },
      sprites: frame.sprites.map(sprite => ({
        ...sprite,
        span: renumber(sprite.span)
      }))
    }))
    const spans = score.spans
      .map(span => ({ ...span, id: numbers.get(span.id) }))
      .sort((a, b) => a.id - b.id)
    return { ...score, frames, spans }
  }
  assert.deepEqual(getScore('legoMx2004'), getScore('legoProjector'))
  // The MX 2004 re-save of Rubik Maker put the System Mac palette into
  // frame 1's palette channel; nothing else differs:
  const rubik = getScore('rubikMx2004')
  assert.deepEqual(rubik.frames[0].palette, { castLib: -1, id: -1 })
  rubik.frames[0].palette = null
  assert.deepEqual(rubik, getScore('rubik'))
})

test('reads labels', () => {
  assert.deepEqual(getMovie('playground').score.labels, [
    { frame: 1, name: 'login' },
    { frame: 11, name: 'main' },
    // A label past the last frame:
    { frame: 21, name: 'end' }
  ])
  assert.deepEqual(getMovie('history').score.labels, [
    { frame: 11, name: 'end' }
  ])
  assert.deepEqual(getMovie('rubik').score.labels, [
    { frame: 1, name: 'start' },
    { frame: 10, name: 'add' },
    { frame: 20, name: 'delete' },
    { frame: 30, name: 'error' }
  ])
  assert.deepEqual(getMovie('legoProjector').score.labels, [])
})
