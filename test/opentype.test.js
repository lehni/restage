import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fontkit from 'fontkit'
import { writeFont } from '../src/opentype.js'

// A font as readFont() returns it, with a triangle and a curved shape whose
// points fall between font units, as scaled compound glyphs do:
const font = {
  unitsPerEm: 2048,
  ascent: 1900,
  descent: 500,
  lineGap: 171,
  glyphs: new Map([
    [0, { width: 1024, commands: [] }],
    [32, { width: 600, commands: [] }],
    [
      65,
      {
        width: 1200,
        commands: [
          ['M', 0, 0],
          ['L', 600, 1400],
          ['L', 1200, 0]
        ]
      }
    ],
    [
      233,
      {
        width: 1100.5,
        commands: [
          ['M', 550, 0],
          ['C', 850, 0, 1000, 200, 1000, 500.5],
          ['L', 100.25, 500.5],
          ['M', 300, 1200],
          ['L', 500, 1500],
          ['L', 600, 1200]
        ]
      }
    ]
  ])
}

function getCommands(glyph) {
  return glyph.path.commands.map(({ command, args }) => [command, ...args])
}

test('writes fonts with PostScript outlines', () => {
  const result = fontkit.create(Buffer.from(writeFont(font, 'Test *')))
  assert.equal(result.type, 'TTF')
  assert.ok(result['CFF '])
  assert.equal(result.unitsPerEm, 2048)
  assert.equal(result.ascent, 1900)
  assert.equal(result.descent, -500)
  // The line gap goes below the text, as Windows draws it with Director:
  assert.equal(result.lineGap, 171)
  assert.deepEqual(
    [
      result['OS/2'].typoAscender,
      result['OS/2'].typoDescender,
      result['OS/2'].typoLineGap,
      result['OS/2'].winAscent,
      result['OS/2'].winDescent
    ],
    [1900, -500, 171, 1900, 500]
  )
  assert.equal(result.postscriptName, 'Test')
  assert.equal(result.numGlyphs, 4)
  assert.equal(result.glyphForCodePoint(32).advanceWidth, 600)
  const triangle = result.glyphForCodePoint(65)
  assert.equal(triangle.advanceWidth, 1200)
  assert.deepEqual(getCommands(triangle), [
    ['moveTo', 0, 0],
    ['lineTo', 600, 1400],
    ['lineTo', 1200, 0],
    ['closePath']
  ])
})

test('writes curves and points between font units', () => {
  const result = fontkit.create(Buffer.from(writeFont(font, 'Test *')))
  const glyph = result.glyphForCodePoint(233)
  assert.equal(glyph.advanceWidth, 1101)
  assert.deepEqual(getCommands(glyph), [
    ['moveTo', 550, 0],
    ['bezierCurveTo', 850, 0, 1000, 200, 1000, 500.5],
    ['lineTo', 100.25, 500.5],
    ['closePath'],
    ['moveTo', 300, 1200],
    ['lineTo', 500, 1500],
    ['lineTo', 600, 1200],
    ['closePath']
  ])
})
