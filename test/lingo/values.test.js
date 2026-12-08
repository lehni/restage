import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  add,
  date,
  chunk,
  chunks,
  concat,
  deleteChunk,
  deleteOne,
  divide,
  equals,
  findPos,
  findPosNear,
  float,
  getAt,
  ilk,
  listP,
  getaProp,
  greaterThan,
  image,
  integer,
  isTrue,
  lessThan,
  list,
  multiply,
  notEquals,
  offset,
  point,
  propList,
  putAfter,
  putInto,
  rect,
  rgb,
  setAt,
  settings,
  sort,
  string,
  subtract,
  sum,
  symbol,
  value
} from '../../src/lingo/values.js'

function assertEquals(actual, expected) {
  assert.ok(
    equals(actual, expected),
    `${string(actual)} should equal ${string(expected)}`
  )
}

test('divides integers like Lingo', () => {
  assert.equal(divide(5, 2), 2)
  assert.equal(divide(-5, 2), -2)
  assertEquals(divide(5, float(2)), float(2.5))
  assert.equal(string(divide(5, float(2))), '2.5000')
  assertEquals(divide(point(10, 20), 4), point(2, 5))
  assert.throws(() => divide(1, 0), /Division by zero/)
})

test('refuses to divide floats by zero, as Director does', () => {
  assert.throws(() => divide(float(2), 0), /Division by zero/)
  assert.throws(() => divide(float(2), list(0, 0)), /Division by zero/)
})

test('tells whether deleteOne found the value', () => {
  // The playground only updates its user bar when the user was in the list:
  const users = list('anna', 'bert')
  assert.deepEqual(
    [deleteOne(users, 'bert'), deleteOne(users, 'carl'), users],
    [1, 0, list('anna')]
  )
})

test('adds points and lists element-wise', () => {
  const total = sum(point(1, 2), list(10, 20))
  assertEquals(total, point(11, 22))
  assert.equal(string(total), 'point(11, 22)')
  // The first operand's type wins, so a list stays a list, as the
  // playground's scale handle sends it to its server:
  assert.equal(string(sum(list(10, 20), point(1, 2))), '[11, 22]')
  assertEquals(subtract(point(5, 5), point(1, 2)), point(4, 3))
  assertEquals(multiply(list(1, 2), 3), list(3, 6))
  assertEquals(sum(rect(0, 0, 10, 10), rect(1, 1, 1, 1)), rect(1, 1, 11, 11))
  assert.equal(string(multiply(float(2), 3)), '6.0000')
})

test('reads and sets properties by key in brackets', () => {
  const props = propList(['m', 1], [symbol('x'), 2])
  assert.equal(getAt(props, 'm'), 1)
  assert.equal(getAt(props, symbol('X')), 2)
  assert.equal(getAt(props, 2), 2)
  setAt(props, 'y', 3)
  assert.equal(props.getaProp('y'), 3)
})

test('finds strings in lists by their case', () => {
  const props = propList(['m', 1], ['M', 2])
  assert.equal(props.getaProp('M'), 2)
  assert.equal(props.getaProp('X'), undefined)
  props.setaProp('X', 9)
  assert.equal(props.count, 3)
  assert.equal(list('a', 'B').getPos('b'), 0)
  // Symbols stay names in any case:
  assert.equal(propList([symbol('ab'), 1]).getaProp(symbol('AB')), 1)
})

test('keeps strings that are no numbers in float()', () => {
  assertEquals(float(' 2'), float(2))
  assertEquals(float('2e3'), float(2000))
  assert.equal(float('Lb'), 'Lb')
  assert.equal(float('1.5x'), '1.5x')
  assert.equal(float(''), '')
})

test('reads whole numbers from the start of strings in integer()', () => {
  assert.equal(integer(' 5'), 5)
  assert.equal(integer('3 4'), 3)
  assert.equal(integer('1)'), 1)
  assert.equal(integer('-7'), -7)
  for (const text of ['2.7', '12abc', '+7', '', 'abc', '2e3']) {
    assert.equal(integer(text), undefined, text)
  }
  // Wrapped to 32 bits:
  assert.equal(integer('99999999999'), 1215752191)
})

test('keeps VOID in integer()', () => {
  assert.equal(integer(undefined), undefined)
})

test('rounds integer()', () => {
  assert.equal(integer(float(2.5)), 3)
  assert.equal(integer(float(-2.5)), -3)
  assert.equal(integer(float(-1.9999)), -2)
  assert.equal(integer('12'), 12)
})

test('compares like Lingo', () => {
  assert.ok(equals('Author', 'author'))
  assert.ok(equals(list(float(0), float(0)), list(0, 0)))
  assert.equal(notEquals(list(), list()), false)
  assert.ok(equals(true, 1))
  assert.ok(equals(symbol('foo'), symbol('FOO')))
  assert.ok(isTrue(1))
  assert.equal(isTrue(float(0)), false)
  assert.equal(isTrue(undefined), false)
})

test('symbols ignore case', () => {
  assert.equal(symbol('_A'), symbol('_a'))
  const props = propList([symbol('_A'), 1], [symbol('_a'), 2])
  assert.equal(props.count, 2)
  assert.equal(getaProp(props, symbol('_a')), 1)
  // Symbols keep the spelling they were first made with:
  props.addProp(symbol('Subject'), 'hello')
  assert.equal(props.subject, 'hello')
  assert.equal(props.missing, undefined)
  assert.equal(string(props), '[#_A: 1, #_A: 2, #Subject: "hello"]')
})

test('prints numbers', () => {
  assert.equal(concat('x', float(1.5)), 'x1.5000')
  settings.floatPrecision = 1
  assert.equal(concat('x', float(1.5)), 'x1.5')
  settings.floatPrecision = 4
  assert.equal(concat(1, true), '11')
  assert.equal(string(undefined), '')
})

test('keeps sorted lists sorted', () => {
  const sorted = list(3, 1)
  sort(sorted)
  sorted.add(2)
  assertEquals(sorted, list(1, 2, 3))
  const pairs = list()
  sort(pairs)
  pairs.add(list(5, 'b'))
  pairs.add(list(1, 'a'))
  assert.equal(getAt(getAt(pairs, 1), 2), 'a')
})

test('reads chunks', () => {
  assert.equal(chunk('a,b,c', 'item', 2), 'b')
  assert.equal(chunk('one two  three', 'word', 3), 'three')
  assert.equal(chunk('abcdef', 'char', 2, 4), 'bcd')
  assert.equal(chunks('a\rb', 'line').count, 2)
  // Lines end at returns only, as in Director 8.5:
  assert.equal(chunk('a\nb\r\nc', 'line', 2), '\nc')
  assert.equal(chunks('', 'item').count, 0)
  assert.equal(chunks('a,b', 'items').count, 2)
  assert.equal(putInto('abc', 'X', ['char', 2]), 'aXc')
  assert.equal(putInto('a,b', 'c', ['item', 4]), 'a,b,,c')
  assert.equal(putAfter('a', 'b'), 'ab')
  assert.equal(deleteChunk('a\rb\rc', ['line', 1]), 'b\rc')
  settings.itemDelimiter = '\t'
  assert.equal(chunk('a\tb', 'item', 2), 'b')
  settings.itemDelimiter = ','
  const reader = propList([symbol('line'), 3])
  assert.equal(chunks(reader, 'line'), 3)
})

test('evaluates value()', () => {
  assertEquals(value('point(0, 0)'), point(0, 0))
  assertEquals(value('rgb( 0, 0, 0 )'), rgb(0, 0, 0))
  const props = value('[#a: 1.5, #b: [1, -2]]')
  assertEquals(
    props,
    propList(
      [symbol('a'), float(1.5)],
      [symbol('b'), list(1, -2)]
    )
  )
  assert.equal(value('gTarget', { gTarget: 'field' }), 'field')
  assert.equal(value(12), 12)
  assert.throws(() => value('foo(1)'), /Unsupported value\(\) expression/)
})

test('tells add() from +', () => {
  const items = list(1)
  add(items, 2)
  assertEquals(items, list(1, 2))
  assertEquals(sum(list(1), 2), list(3))
})

test('offsets strings and rects', () => {
  assert.equal(offset('B', 'abc'), 2)
  assert.equal(offset('x', 'abc'), 0)
  assertEquals(offset(rect(0, 0, 10, 10), 5, -5), rect(5, -5, 15, 5))
})

test('compares VOID and numeric strings like Director', () => {
  assert.equal(equals(undefined, 0), true)
  assert.equal(equals(0, undefined), false)
  assert.equal(equals(undefined, undefined), true)
  assert.equal(lessThan(undefined, 1), true)
  assert.equal(equals('5', 5), true)
  assert.equal(equals('', 0), true)
  assert.equal(equals('abc', 5), false)
  assert.equal(lessThan('10', 9), false)
  assert.equal(greaterThan('10', 9), true)
  assert.equal(lessThan('abc', 'abd'), true)
})

test('tests points inside rects', () => {
  assert.equal(point(1, 1).inside(rect(0, 0, 5, 5)), true)
  assert.equal(point(5, 5).inside(rect(0, 0, 5, 5)), false)
})

test('makes colours from hex strings', () => {
  assertEquals(rgb('#FF8000'), rgb(255, 128, 0))
})

test('adds colours', () => {
  assertEquals(sum(rgb(255, 0, 0), rgb(200, 200, 200)), rgb(255, 200, 200))
  assertEquals(subtract(rgb(10, 10, 10), rgb(20, 0, 0)), rgb(0, 10, 10))
})

test('sorts objects by their value', () => {
  const [a, b, c] = [1, 2, 3].map(value => ({ valueOf: () => value }))
  const items = list(c, a, b)
  sort(items)
  assert.deepEqual([...items], [a, b, c])
})

test('makes dates of a day, with its seconds to set', () => {
  const day = date(2001, 8, 11)
  assert.deepEqual(
    [day.year, day.month, day.day, day.seconds],
    [2001, 8, 11, 0]
  )
  day.seconds = 3600
  assert.equal(day.seconds, 3600)
  assert.equal(ilk(day, symbol('date')), true)
  assert.equal(listP(day), false)
})

test('makes white images and reads their pixels', () => {
  const picture = image(3, 2, 32)
  assert.deepEqual([picture.width, picture.height], [3, 2])
  assert.ok(equals(picture.rect, rect(0, 0, 3, 2)))
  assert.ok(equals(picture.getPixel(2, 1), rgb(255, 255, 255)))
})

test('fills rects of images', () => {
  const picture = image(3, 2, 32)
  picture.fill(rect(1, 0, 3, 1), rgb(255, 0, 0))
  assertEquals(picture.getPixel(0, 0), rgb(255, 255, 255))
  assertEquals(picture.getPixel(2, 0), rgb(255, 0, 0))
  assertEquals(picture.getPixel(2, 1), rgb(255, 255, 255))
})

test('copies pixels with background transparent ink, leaving out white', () => {
  const source = image(2, 1, 32)
  source.rgba.set([0, 0, 0, 255], 0)
  const picture = image(2, 1, 32)
  picture.fill(picture.rect, rgb(255, 0, 0))
  picture.copyPixels(
    source,
    picture.rect,
    source.rect,
    propList([symbol('ink'), 36])
  )
  assertEquals(picture.getPixel(0, 0), rgb(0, 0, 0))
  assertEquals(picture.getPixel(1, 0), rgb(255, 0, 0))
})

test('blends the pixels of 32-bit images by their alpha', () => {
  const source = image(3, 1, 32)
  source.rgba.set([0, 0, 0, 255, 240, 240, 240, 0, 0, 0, 0, 128])
  const picture = image(3, 1, 32)
  picture.copyPixels(source, picture.rect, source.rect)
  assertEquals(picture.getPixel(0, 0), rgb(0, 0, 0))
  assertEquals(picture.getPixel(1, 0), rgb(255, 255, 255))
  assertEquals(picture.getPixel(2, 0), rgb(127, 127, 127))
  assert.equal(picture.rgba[2 * 4 + 3], 255)
})

test('copies pixels to the whole pixels of rects', () => {
  const source = image(2, 2, 32)
  source.rgba.set([255, 0, 0, 255], 0)
  const picture = image(4, 4, 32)
  // As rect(0, 0, 3, 3):
  picture.copyPixels(source, rect(0.4, 0.4, 2.6, 2.6), source.rect)
  assert.equal(picture.rgba.length, 4 * 4 * 4)
  assertEquals(picture.getPixel(0, 0), rgb(255, 0, 0))
  assertEquals(picture.getPixel(1, 1), rgb(255, 255, 255))
})

test('averages the pixels it shrinks, unless its ink is background transparent', () => {
  // Fever's sound samples the quarters of its screen this way:
  const source = image(4, 2, 32)
  source.fill(rect(0, 0, 1, 2), rgb(0, 0, 0))
  source.fill(rect(2, 0, 3, 1), rgb(0, 0, 0))
  const picture = image(2, 1, 32)
  picture.copyPixels(source, picture.rect, source.rect)
  assertEquals(picture.getPixel(0, 0), rgb(128, 128, 128))
  assertEquals(picture.getPixel(1, 0), rgb(191, 191, 191))
  // Its screen copies itself slightly smaller with background transparent
  // ink, and stays black and white:
  const colors = image(2, 1, 32)
  colors.fill(rect(0, 0, 1, 1), rgb(0, 0, 0))
  colors.fill(rect(1, 0, 2, 1), rgb(255, 0, 0))
  const pixel = image(1, 1, 32)
  pixel.copyPixels(
    colors,
    pixel.rect,
    colors.rect,
    propList([symbol('ink'), 36])
  )
  assertEquals(pixel.getPixel(0, 0), rgb(255, 0, 0))
})

test('copies pixels between images, scaled to the destination', () => {
  const source = image(2, 2, 32)
  // The top left pixel is red:
  source.rgba.set([255, 0, 0, 255], 0)
  const picture = image(4, 4, 32)
  picture.copyPixels(source, rect(0, 0, 4, 4), source.rect)
  assert.ok(equals(picture.getPixel(1, 1), rgb(255, 0, 0)))
  assert.ok(equals(picture.getPixel(2, 2), rgb(255, 255, 255)))
  // Rects reaching outside either image copy what overlaps:
  picture.copyPixels(source, rect(3, 3, 5, 5), rect(0, 0, 2, 2))
  assert.ok(equals(picture.getPixel(3, 3), rgb(255, 0, 0)))
})

test('finds the positions of properties, VOID without them', () => {
  const props = propList([symbol('a'), 1], [symbol('b'), 2])
  assert.equal(findPos(props, symbol('b')), 2)
  assert.equal(props.findPos('b'), 2)
  assert.equal(findPos(props, symbol('c')), undefined)
  assert.equal(findPos(list(3, 4), 4), 2)
  assert.equal(findPos(list(3, 4), 9), 0)
})

test('finds the nearest positions in sorted lists', () => {
  const props = propList([30, 3], [10, 1], [20, 2])
  assert.equal(findPosNear(props, 15), 4)
  assert.equal(findPosNear(props, 20), 3)
  sort(props)
  assert.equal(findPosNear(props, 15), 2)
  assert.equal(findPosNear(props, 20), 2)
  assert.equal(findPosNear(props, 5), 1)
  assert.equal(findPosNear(props, 35), 4)
  const items = list(7, 3, 5)
  assert.equal(findPosNear(items, 6), 0)
  assert.equal(findPosNear(items, 5), 3)
  sort(items)
  assert.equal(items.findPosNear(6), 3)
  assert.equal(items.findPosNear(9), 4)
})

test('tells numbers by their ilk', () => {
  assert.equal(ilk(1, symbol('number')), true)
  assert.equal(ilk(float(1.5), symbol('number')), true)
  assert.equal(ilk(symbol('a'), symbol('number')), false)
  assert.equal(ilk(1, symbol('float')), false)
})
