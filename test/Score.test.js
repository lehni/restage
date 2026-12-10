import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import {
  readRifxTestMovie,
  readTestMovie,
  testMovieNames
} from './helpers/movies.js'

const movies = {}

function getMovie(key) {
  return (movies[key] ||= new Movie(readTestMovie(key)))
}

function getFrame(number) {
  return getMovie('score').score.frames[number - 1]
}

function getMemberName(memberRef) {
  return memberRef && getMovie('score').getMember(memberRef.slot).name
}

function getSprite(frameNumber, channel) {
  return getFrame(frameNumber).sprites.find(
    sprite => sprite.channel === channel
  )
}

function getSpan(key, id) {
  return getMovie(key).score.spans.find(span => span.id === id)
}

test('decodes every frame', () => {
  const frameCounts = { score: 6, spans: 5, basic: 2 }
  for (const [key, count] of Object.entries(frameCounts)) {
    assert.equal(getMovie(key).score.frames.length, count, key)
  }
  // Director 8.5 starts movies with 150 channels:
  assert.equal(getMovie('score').score.channelCount, 150)
  assert.equal(getMovie('settings').score.channelCount, 200)
})

test('reads frame scripts', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map(number =>
      getMemberName(getFrame(number).script?.member)
    ),
    [undefined, 'pause', 'pause', 'pause', undefined]
  )
})

test('reads the palette channel', () => {
  assert.equal(getFrame(1).palette, null)
  assert.deepEqual(getFrame(3).palette, { castLib: -1, id: -101 })
})

test('reads tempo, transitions and sounds', () => {
  const { frames } = getMovie('score').score
  assert.deepEqual(
    frames.map(({ tempo }) => tempo),
    [20, 0, 0, 0, 0, 0]
  )
  for (const frame of frames) {
    assert.equal(frame.transition, null)
    assert.deepEqual(frame.sounds, [null, null])
  }
})

test('reads the sprites of a frame', () => {
  const { sprites } = getFrame(1)
  assert.deepEqual(
    sprites.map(({ channel }) => channel),
    [1, 2, 3]
  )
  const sprite = getSprite(1, 1)
  assert.equal(getMemberName(sprite.member), 'box')
  assert.deepEqual(sprite.loc, [100, 100])
  assert.equal(sprite.ink, 8)
  assert.equal(sprite.blend, 50)
  const outline = getSprite(1, 3)
  assert.deepEqual([outline.width, outline.height], [100, 50])
})

test('carries channels over from frame to frame', () => {
  const span = getSpan('score', getSprite(1, 1).span)
  assert.deepEqual([span.startFrame, span.endFrame], [1, 3])
  assert.equal(getSprite(3, 1).span, span.id)
  assert.equal(getSprite(4, 1), undefined)
  assert.equal(getFrame(4).sprites.length, 2)
})

test('attaches behaviours with their parameters', () => {
  // Director fills in the defaults of the behaviour's properties:
  const { behaviors } = getSpan('score', getSprite(1, 3).span)
  assert.deepEqual(
    behaviors.map(({ member, parameters }) => [
      getMemberName(member),
      parameters
    ]),
    [['mover', '[#pSpeed: 1]']]
  )
})

test('gives the script channel its span', () => {
  const { script } = getFrame(2)
  const span = getSpan('score', script.span)
  assert.deepEqual([span.channel, span.startFrame, span.endFrame], [0, 2, 4])
  assert.deepEqual(span.behaviors, [
    { member: script.member, parameters: null }
  ])
})

test('covers each sprite by its span', () => {
  for (const key of testMovieNames) {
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
  // Colours set as rgb() stay RGB, the others are palette indexes:
  const box = getSprite(1, 1)
  assert.deepEqual(box.foreColor, [255, 0, 0])
  assert.equal(box.backColor, 0)
  assert.deepEqual([box.rotation, box.flipH, box.flipV], [0, false, false])
  const turned = getSprite(1, 2)
  assert.equal(turned.foreColor, 255)
  assert.deepEqual(
    [turned.rotation, turned.flipH, turned.flipV],
    [-90, true, true]
  )
})

test('reads line sizes as Director gives them', () => {
  // Stored as the line size plus one:
  const outline = getSprite(1, 3)
  assert.equal(outline.lineSize, 1)
  assert.equal(getMovie('score').getMember(outline.member.slot).lineSize, 1)
  assert.equal(getSprite(1, 1).lineSize, 0)
})

test('decodes XFIR and RIFX saves alike', () => {
  assert.deepEqual(
    new Movie(readRifxTestMovie('score')).score,
    getMovie('score').score
  )
})

test('reads labels', () => {
  assert.deepEqual(getMovie('score').score.labels, [
    { frame: 1, name: 'start' },
    { frame: 4, name: 'end' }
  ])
  assert.deepEqual(getMovie('basic').score.labels, [])
})
