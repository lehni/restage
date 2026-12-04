import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { getShapePath } from '../src/vectorShapes.js'
import { getSpriteBox } from '../src/sprites.js'
import { list, point, propList, symbol } from '../src/lingo/values.js'
import { readMovie } from './corpus.js'

function createShape() {
  const player = new Player(new Movie(readMovie('legoEps')))
  const castLib = player.getCastLib(1)
  return { player, member: player.createObject(symbol('vectorShape'), castLib) }
}

function getSquare(from, to) {
  return list(
    ...[[from, from], [to, from], [to, to], [from, to]].map(([h, v]) =>
      propList([symbol('vertex'), point(h, v)])
    )
  )
}

test('creates vector shapes', () => {
  const { player, member } = createShape()
  const { movie } = player
  assert.equal(member.type, symbol('vectorShape'))
  assert.equal(member.castLibNum, 1)
  const { slot } = member.member
  assert.equal(movie.getMember(slot, 1), member.member)
  assert.ok(slot > 1 && movie.getMember(slot - 1, 1))
  member.erase()
  assert.equal(movie.getMember(slot, 1), undefined)
})

test('erases members once', () => {
  const { player, member } = createShape()
  const { members } = player.movie
  const count = members.length
  const last = members.at(-2)
  member.erase()
  member.erase()
  assert.equal(members.length, count - 1)
  assert.equal(members.at(-1), last)
})

test('keeps the origin when vertices change', () => {
  const { member } = createShape()
  member.vertexList = getSquare(-10, 10)
  member.centerRegPoint = true
  member.centerRegPoint = false
  member.vertexList = getSquare(0, 40)
  // The box grows by a pixel around the vertices:
  assert.deepEqual(member.regPoint, point(1, 1))
  assert.equal(member.width, 42)
  assert.match(getShapePath(member.member), /^M 0 0 /)
})

test('centres the origin', () => {
  const { member } = createShape()
  member.vertexList = getSquare(-10, 10)
  member.centerRegPoint = true
  member.vertexList = getSquare(0, 40)
  assert.deepEqual(member.regPoint, point(21, 21))
})

test('takes vertices as lists', () => {
  const { member } = createShape()
  member.vertexList = list(
    propList([symbol('vertex'), list(1, 2)]),
    propList([symbol('vertex'), point(3, 4)])
  )
  assert.deepEqual(member.vertexList[0].getProp(symbol('vertex')), point(1, 2))
})

test('draws curves from handles', () => {
  const vertexList = [
    { vertex: [0, 0], handle1: [10, 0] },
    { vertex: [100, 0], handle2: [0, 10] }
  ]
  assert.equal(
    getShapePath({ vertexList, closed: false }),
    'M 0 0 C 10 0 100 10 100 0'
  )
})

test('places vector shapes at their origin', () => {
  const { player, member } = createShape()
  member.vertexList = getSquare(-10, 10)
  const { castLib, slot } = member.member
  const box = getSpriteBox(player.movie, {
    member: { castLib, slot },
    loc: [100, 50],
    rotation: 0,
    flipH: false,
    flipV: false
  })
  const { left, top, width, height, origin } = box
  assert.deepEqual([left, top, width, height], [89, 39, 22, 22])
  assert.deepEqual(origin, [11, 11])
})
