import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCharLoc, layoutText } from '../src/texts.js'
import { Movie } from '../src/Movie.js'
import { readFileSync } from 'node:fs'
import { legoImport, readMovie } from './corpus.js'

// A font with a 9 pixel strike whose glyphs are as wide as their code says,
// and outline glyphs for other sizes, 8, 12 and 4 pixels wide at 16:
const font = {
  unitsPerEm: 2048,
  ascent: 2048,
  descent: 512,
  lineGap: 0,
  glyphs: new Map([
    [97, { width: 1024, commands: [] }],
    [98, { width: 1536, commands: [] }],
    [32, { width: 512, commands: [] }]
  ]),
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

// Members with one paragraph format, unless they give their own:
function createMember(text, { runs, paragraphs, rect, ...format } = {}) {
  return {
    text,
    runs: runs ?? [{ position: 0, ...style }],
    paragraphs: paragraphs ?? [createParagraph(0, format)],
    rect: rect ?? [0, 0, 100, 100]
  }
}

function createParagraph(position, format = {}) {
  return {
    position,
    alignment: 'left',
    leftIndent: 0,
    firstIndent: 0,
    fixedLineSpace: 0,
    spaceBefore: 0,
    spaceAfter: 0,
    tabs: [],
    ...format
  }
}

function layout(text, format = {}) {
  return layoutText(createMember(text, format), getFont)
}

test('measures fonts that movies leave to the system as the Mac did', () => {
  // Arial's ascent, descent and line gap of 1854, 434 and 67 to its 2048, at
  // 24 pixels, with the gap below the text, as the Mac's leading:
  const getLine = font => {
    const runs = [{ position: 0, ...style, font, size: 24 }]
    const [{ ascent, descent }] = layoutText(
      createMember('Hxg', { runs }),
      getFont
    ).lines
    return [ascent, descent]
  }
  assert.deepEqual(getLine('Arial'), [22, 6])
  // Fonts it doesn't know get Helvetica's:
  assert.deepEqual(getLine('Unknown'), getLine('Helvetica'))
})

test('measures embedded fonts as Director 8.5 does', () => {
  // Their rounded ascent and descent, their rounded line gap below the text,
  // as Windows' external leading, and in fields and buttons a pixel more:
  const getLine = (type, lineGap) =>
    layoutText({ ...createMember('Hxg'), type }, () => ({ ...font, lineGap }))
      .lines[0]
  assert.deepEqual(
    [
      getLine('field', 0),
      getLine('button', 0),
      getLine('text', 0),
      getLine('field', 171),
      getLine('text', 171)
    ].map(({ ascent, descent }) => [ascent, descent]),
    [[9, 2 + 1], [9, 2 + 1], [9, 2], [9, 2 + 1 + 1], [9, 2 + 1]]
  )
})

test('reads long text from all its sections', () => {
  const movie = new Movie(new Uint8Array(readFileSync(legoImport)))
  const { text } = movie.members.find(({ name }) => name === 'AI')
  assert.ok(text.startsWith('%!PS-Adobe-3.0'))
  assert.ok(text.endsWith('%%EOF\r'))
})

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

test('starts paragraphs at their first indent', () => {
  // As Vectorama's messages hang their sender left of the indent:
  const { lines } = layout('»\ta\r»', {
    leftIndent: 15,
    firstIndent: -15,
    tabs: [15]
  })
  assert.deepEqual(
    lines.map(({ pieces }) => pieces.map(({ x }) => x)),
    [[0, 15], [0]]
  )
  const { paragraphs } = new Movie(readMovie('playground')).members.find(
    member => member.name === 'messages text'
  )
  assert.equal(paragraphs[0].firstIndent, -30)
})

test('lays out paragraphs in their own formats, spaced before and after', () => {
  const { lines, height } = layout('a\ra\ra', {
    paragraphs: [
      // The first one is spaced from the top too, as Vectorama's menus with
      // -3 before and 3 after show:
      createParagraph(0, { spaceBefore: -3, spaceAfter: 2 }),
      createParagraph(2, { spaceBefore: 7, leftIndent: 4 }),
      createParagraph(4)
    ]
  })
  assert.deepEqual(
    lines.map(({ y, pieces }) => [y, pieces[0].x]),
    [[6, 0], [26, 4], [37, 0]]
  )
  assert.equal(height, 39)
  // As Vectorama's login window puts its instructions below its title:
  const { text, paragraphs } = new Movie(readMovie('playground')).members.find(
    member => member.name === 'login title'
  )
  assert.deepEqual(
    paragraphs.map(({ position, spaceBefore }) => [position, spaceBefore]),
    [[0, 0], [text.indexOf('please'), 7]]
  )
})

test('draws fonts that are not embedded as text', () => {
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

test('puts what a fixed line space adds above the line', () => {
  const { lines } = layout('a\ra', { fixedLineSpace: 14 })
  assert.deepEqual(
    lines.map(({ y }) => y),
    [12, 26]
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

test('tells where lines start and end in the text', () => {
  const { lines } = layout('ab a\rb', { rect: [0, 0, 10, 100] })
  assert.deepEqual(
    lines.map(({ start, end }) => [start, end]),
    [[0, 3], [3, 4], [5, 6]]
  )
})

test('keeps lines whole without word wrap', () => {
  const member = { ...createMember('ab a', { rect: [0, 0, 10, 100] }) }
  member.wordWrap = false
  assert.equal(layoutText(member, getFont).lines.length, 1)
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

test('lays out outline glyphs at sizes without a strike', () => {
  const { lines } = layout('ab a', {
    runs: [{ position: 0, ...style, size: 16 }]
  })
  assert.deepEqual(
    lines[0].pieces.map(({ x, text, font, size }) => [x, text, font, size]),
    [
      [0, 'a', 'Mono *', 16],
      [8, 'b', 'Mono *', 16],
      [24, 'a', 'Mono *', 16]
    ]
  )
  assert.equal(lines[0].width, 32)
})

test('aligns lines in the box', () => {
  // The glyphs are 4 and 5 pixels wide, in a box 100 wide:
  const getXs = alignment =>
    layout('ab', { alignment }).lines.map(({ width, pieces }) => [
      width,
      pieces.map(({ x }) => x)
    ])
  assert.deepEqual(getXs('left'), [[9, [0, 4]]])
  assert.deepEqual(getXs('center'), [[54, [45, 49]]])
  assert.deepEqual(getXs('right'), [[100, [91, 95]]])
})
