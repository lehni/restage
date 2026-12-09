import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { getShapePath } from '../src/vectorShapes.js'
import { getSpriteBox } from '../src/sprites.js'
import { list, point, propList, symbol } from '../src/lingo/values.js'
import { readTestMovie } from './helpers/movies.js'

function createShape() {
  const player = new Player(new Movie(readTestMovie('basic')))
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

test('adds vertices', () => {
  // As Vectorama's pen draws:
  const { member } = createShape()
  member.vertexList = getSquare(0, 10)
  member.addVertex(2, point(5, 0))
  member.addVertex(6, point(0, 5), point(1, 0), point(-1, 0))
  assert.deepEqual(
    [...member.vertexList].map(vertex => vertex.getProp(symbol('vertex'))),
    [
      point(0, 0),
      point(5, 0),
      point(10, 0),
      point(10, 10),
      point(0, 10),
      point(0, 5)
    ]
  )
  assert.deepEqual(
    member.vertexList[5].getProp(symbol('handle2')),
    point(-1, 0)
  )
})

test('places the origin on the reg point vertex once it is there', () => {
  // Vectorama's pen empties its shape, then adds the vertices it draws:
  const { member } = createShape()
  member.vertexList = getSquare(0, 10)
  member.regPointVertex = 1
  member.vertexList = list()
  member.addVertex(1, point(5, 6))
  assert.deepEqual(member.member.origin, [5, 6])
})

test('switches between the reg point vertex and the centre', () => {
  // As Vectorama moves the reg point of drawings to add curves:
  const { member } = createShape()
  member.vertexList = getSquare(0, 10)
  member.regPointVertex = 2
  assert.deepEqual(member.member.origin, [10, 0])
  member.centerRegPoint = true
  assert.deepEqual(
    [member.member.origin, member.regPointVertex],
    [[5, 5], 0]
  )
  member.regPointVertex = 2
  assert.deepEqual(
    [member.member.origin, member.centerRegPoint],
    [[10, 0], false]
  )
  member.regPoint = point(1, 1)
  assert.equal(member.regPointVertex, 0)
})

test('takes curves apart at newCurve', () => {
  const { member } = createShape()
  const newCurve = list(symbol('newCurve'))
  member.vertexList = list(...getSquare(0, 10), newCurve, ...getSquare(20, 30))
  assert.equal(member.vertexList.length, 9)
  assert.deepEqual(member.vertexList[4], newCurve)
  member.closed = true
  assert.equal(
    getShapePath(member.member),
    'M 0 0 C 0 0 10 0 10 0 C 10 0 10 10 10 10 C 10 10 0 10 0 10 ' +
    'C 0 10 0 0 0 0 Z ' +
    'M 20 20 C 20 20 30 20 30 20 C 30 20 30 30 30 30 C 30 30 20 30 20 30 ' +
    'C 20 30 20 20 20 20 Z'
  )
  assert.equal(member.width, 32)
})

test('moves the vertices of curves', () => {
  const { member } = createShape()
  const newCurve = list(symbol('newCurve'))
  member.vertexList = list(...getSquare(0, 10), newCurve, ...getSquare(20, 30))
  const vertices = member.curve.getAt(2).vertex
  assert.deepEqual(vertices.getAt(2), point(30, 20))
  vertices.setAt(2, point(50, 20))
  assert.deepEqual(
    member.vertexList.getAt(7).getProp(symbol('vertex')),
    point(50, 20)
  )
  assert.equal(member.width, 52)
})

test('places the origin at a vertex', () => {
  const { member } = createShape()
  member.vertexList = getSquare(0, 10)
  member.regPointVertex = 2
  assert.equal(member.regPointVertex, 2)
  member.curve.getAt(1).vertex.setAt(2, point(20, 0))
  // The box grows by a pixel around the vertices:
  assert.deepEqual(member.regPoint, point(21, 1))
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

test('sizes shapes as Director 8.5 does', () => {
  // As measured in Director 8.5: Flash pads the points of the shape by the
  // whole stroke, but not where a curve starts unless it starts flat, and
  // the box takes whole pixels:
  const { member } = createShape()
  const getShape = (vertices, strokeWidth) => {
    member.vertexList = list(
      ...vertices.map(([vertex, handle1, handle2]) =>
        propList(
          [symbol('vertex'), point(...vertex)],
          ...(handle1 ? [[symbol('handle1'), point(...handle1)]] : []),
          ...(handle2 ? [[symbol('handle2'), point(...handle2)]] : [])
        )
      )
    )
    member.strokeWidth = strokeWidth
    return [member.width, member.height, member.regPoint]
  }
  const line = [[[0, 0]], [[10, 0]]]
  const arc = [[[0, 0], [20, -10]], [[30, 10], null, [0, -15]]]
  const bend = [[[0, 0]], [[10, 0], [0, 12]], [[-5, 20], null, [8, 0]]]
  assert.deepEqual(getShape(line, 6.25), [17, 14, point(8, 7)])
  assert.deepEqual(getShape(line, 0.04), [10, 0, point(5, 0)])
  assert.deepEqual(getShape(arc, 0), [30, 16, point(15, 8)])
  assert.deepEqual(getShape(arc, 4), [34, 24, point(17, 12)])
  assert.deepEqual(getShape(bend, 9), [33, 38, point(16, 19)])
  // Closing the shape pads where it starts:
  getShape(line, 6.25)
  member.closed = true
  assert.deepEqual([member.width, member.regPoint], [24, point(12, 7)])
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
  // Around their origin, at 11, 11 in their box:
  const { width, height, matrix } = box
  assert.deepEqual([width, height], [22, 22])
  assert.deepEqual(
    matrix.map(value => value + 0),
    [1, 0, 0, 1, 89, 39]
  )
})
