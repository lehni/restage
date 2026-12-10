import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { tokenize } from '../../src/lingo/tokenize.js'
import { readTestMovie, testMovieNames } from '../helpers/movies.js'

function getValues(source) {
  return tokenize(source).map(({ type, value }) => [type, value])
}

test('joins continued lines', () => {
  const tokens = getValues('x = [\u{ac}\n  1, 2]')
  assert.deepEqual(getValues('x = [\\\n  1, 2]'), tokens)
  assert.deepEqual(tokens, [
    ['identifier', 'x'],
    ['operator', '='],
    ['operator', '['],
    ['number', 1],
    ['operator', ','],
    ['number', 2],
    ['operator', ']'],
    ['end', null]
  ])
  assert.deepEqual(
    getValues('a\nb').map(([type]) => type),
    [
      'identifier', 'newline', 'identifier', 'end'
    ]
  )
})

test('continues strings on the next line', () => {
  const tokens = tokenize('"a \u{ac}\nb" & "\\\nc"\nd')
  assert.deepEqual(
    tokens.filter(({ type }) => type === 'string').map(({ value }) => value),
    ['a b', 'c']
  )
  assert.deepEqual(
    tokens.at(-2),
    { type: 'identifier', value: 'd', line: 4, column: 1 }
  )
})

test('keeps comments', () => {
  assert.deepEqual(getValues('a = 1 -- one').at(-2), ['comment', ' one'])
})

test('reads literals', () => {
  const [integer, float, string, symbol, long] = tokenize(
    '2 2.0 "a b" #Name 0.14285714285714285714285714285714'
  )
  assert.deepEqual([integer.value, integer.isFloat], [2, false])
  assert.deepEqual([float.value, float.isFloat], [2, true])
  assert.deepEqual([string.type, string.value], ['string', 'a b'])
  assert.deepEqual([symbol.type, symbol.value], ['symbol', 'Name'])
  assert.equal(long.value, 1 / 7)
  const values = getValues('a[1..n] <> b && c >= d').map(([, value]) => value)
  assert.deepEqual(values, [
    'a',
    '[',
    1,
    '..',
    'n',
    ']',
    '<>',
    'b',
    '&&',
    'c',
    '>=',
    'd',
    null
  ])
})

test('reads numbers without leading digits, and with exponents', () => {
  const tokens = tokenize('.25 7.5e-1 2E2 a[1..5]')
  assert.deepEqual(
    tokens.slice(0, 3).map(({ value, isFloat }) => [value, isFloat]),
    [
      [0.25, true],
      [0.75, true],
      [200, true]
    ]
  )
  assert.deepEqual(
    tokens.slice(4, 8).map(({ value }) => value),
    ['[', 1, '..', 5]
  )
})

test('reads symbols with a space after their #', () => {
  assert.deepEqual(getValues('# rgb')[0], ['symbol', 'rgb'])
})

test('numbers tokens by line', () => {
  const tokens = tokenize('a\n\nb = [\u{ac}\n  c]')
  const getLine = value => tokens.find(token => token.value === value).line
  assert.deepEqual([getLine('a'), getLine('b'), getLine('c')], [1, 3, 4])
})

test('tokenizes every script', () => {
  for (const key of testMovieNames) {
    const movie = new Movie(readTestMovie(key))
    for (const { type, source, name } of movie.members) {
      if (type === 'script') {
        assert.doesNotThrow(() => tokenize(source), `${key}: ${name}`)
      }
    }
  }
})
