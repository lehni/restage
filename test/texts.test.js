import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCharLoc, layoutText } from '../src/texts.js'

// A font with a 9 pixel strike whose glyphs are as wide as their code says:
const font = {
  unitsPerEm: 2048,
  ascent: 2048,
  descent: 512,
  strikes: new Map([
    [
      9,
      new Map([
        ...['a', 'b', '»'].map((char, i) => [
          char.charCodeAt(0),
          { advance: i + 4, path: `M0,-1h${i + 1}v1h-${i + 1}z` }
        ]),
        [32, { advance: 3, path: '' }]
      ])
    ]
  ])
}

const style = { font: 'Mono *', size: 9, color: [0, 0, 0] }

const getFont = name => (name === 'Mono *' ? font : null)

function createMember(text, format = {}) {
  return {
    text,
    runs: [{ position: 0, ...style }],
    alignment: 'left',
    leftIndent: 0,
    fixedLineSpace: 0,
    tabs: [],
    rect: [0, 0, 100, 100],
    ...format
  }
}

function layout(text, format = {}) {
  return layoutText(createMember(text, format), getFont)
}

test('lays out lines', () => {
  const { lines, height } = layout('ab\rba', { fixedLineSpace: 12 })
  assert.deepEqual(
    lines.map(({ y, pieces }) => [y, pieces.map(({ x, path }) => [x, path])]),
    [
      [10, [[0, 'M0,-1h1v1h-1z'], [4, 'M0,-1h2v1h-2z']]],
      [22, [[0, 'M0,-1h2v1h-2z'], [5, 'M0,-1h1v1h-1z']]]
    ]
  )
  assert.equal(height, 24)
})

test('spaces lines by the font without a fixed line space', () => {
  const { lines } = layout('a\ra')
  assert.deepEqual(
    lines.map(({ y }) => y),
    [9, 20]
  )
})

test('indents lines and stops at tabs', () => {
  const { lines } = layout('»\ta', { leftIndent: 4, tabs: [15] })
  assert.deepEqual(
    lines[0].pieces.map(({ x }) => x),
    [4, 15]
  )
})

test('draws fonts without a matching strike as text', () => {
  const { lines } = layout('ab', {
    runs: [{ position: 0, ...style, font: 'Arial' }]
  })
  assert.deepEqual(lines[0].pieces, [
    { x: 0, text: 'ab', font: 'Arial', size: 9, color: [0, 0, 0] }
  ])
})

test('advances over empty glyphs', () => {
  const { lines } = layout('a b')
  assert.deepEqual(
    lines[0].pieces.map(({ x }) => x),
    [0, 7]
  )
})

test('puts the larger half of a fixed line space above', () => {
  const { lines } = layout('a\ra', { fixedLineSpace: 14 })
  assert.deepEqual(
    lines.map(({ y }) => y),
    [11, 25]
  )
})

test('measures lines', () => {
  const { lines } = layout('ab\ra', { fixedLineSpace: 12 })
  assert.deepEqual(
    lines.map(({ y, ascent, descent, width }) => [y, ascent, descent, width]),
    [
      [10, 9, 2, 9],
      [22, 9, 2, 4]
    ]
  )
})

test('locates characters', () => {
  const member = createMember('ab\rba', { fixedLineSpace: 12 })
  assert.deepEqual(getCharLoc(member, 1, getFont), [0, 10])
  assert.deepEqual(getCharLoc(member, 6, getFont), [9, 22])
})

test('wraps lines at spaces', () => {
  const { lines } = layout('ab ab', { rect: [0, 0, 14, 24] })
  assert.deepEqual(
    lines.map(({ pieces }) => pieces.map(({ x }) => x)),
    [
      [0, 4],
      [0, 4]
    ]
  )
})
