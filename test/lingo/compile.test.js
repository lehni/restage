import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { compileScripts } from '../../src/lingo/compile.js'
import { readTestMovie, testMovieNames } from '../helpers/movies.js'
import { decodeLines } from '../helpers/decodeLines.js'
import { importModule } from '../helpers/importModule.js'

const followMouse = {
  name: 'Follow Mouse',
  scriptType: 'score',
  source: [
    '-- Follow the mouse',
    'global gTarget',
    'property pSprite, pTarget, pIndex',
    '',
    'on beginSprite me',
    '  pSprite = sprite(me.spriteNum)',
    '  pTarget = value(pTarget)',
    '  if pSprite.rotation = 0 then',
    '    pIndex = 2',
    '  else',
    '    pIndex = 1',
    '  end if',
    'end',
    '',
    'on prepareFrame me',
    '  aDelta = getAt(the mouseLoc, pIndex) - 4',
    '  if objectP(pTarget) then pTarget.moveTo(aDelta + 1) -- move it',
    'end',
    '',
    'on getPropertyDescriptionList me',
    '  return [#pTarget: [#comment: "target:", #format: #string, #default: ""]]',
    'end',
    ''
  ].join('\n')
}

function compile(source, { name = 'Test', scriptType = 'movie' } = {}) {
  return compileScripts([{ name, scriptType, source }])[0].code
}

test('compiles a behaviour', () => {
  assert.equal(
    compileScripts([followMouse])[0].code,
    [
      '// Follow Mouse',
      'export default function define({',
      '  ScriptObject, equals, getAt, globals, objectP, propList, sprite, subtract,',
      '  sum, symbol, the, value',
      '}) {',
      '  return class FollowMouse extends ScriptObject {',
      '    // Follow the mouse',
      '    pSprite',
      '    pTarget',
      '    pIndex',
      '',
      '    beginSprite() {',
      '      this.pSprite = sprite(this.spriteNum)',
      '      this.pTarget = value(this.pTarget, globals)',
      '      if (equals(this.pSprite.rotation, 0)) {',
      '        this.pIndex = 2',
      '      } else {',
      '        this.pIndex = 1',
      '      }',
      '    }',
      '',
      '    prepareFrame() {',
      '      let aDelta',
      '      aDelta = subtract(getAt(the.mouseLoc, this.pIndex), 4)',
      '      if (objectP(this.pTarget)) { // move it',
      '        this.pTarget.moveTo(sum(aDelta, 1))',
      '      }',
      '    }',
      '',
      '    getPropertyDescriptionList() {',
      `      return propList([symbol('pTarget'), propList([symbol('comment'), 'target:'], [symbol('format'), symbol('string')], [symbol('default'), ''])])`,
      '    }',
      '  }',
      '}',
      ''
    ].join('\n')
  )
})

test('compiles a movie script', async () => {
  const code = compile(
    [
      'on distance a, b',
      '  return length(a - b)',
      'end',
      '',
      'on length v',
      '  return sqrt(v[1] * v[1] + v[2] * v[2])',
      'end'
    ].join('\n')
  )
  assert.match(
    code,
    /^ {4}distance\(a, b\) \{\n {6}return movie\.length\(subtract\(a, b\)\)$/m
  )
  const define = await importModule(code)
  assert.deepEqual(Object.keys(define({ movie: {} })), ['distance', 'length'])
})

test('counts chunks by their plural names too', () => {
  const code = compile('on countItems s\n  return s.items.count\nend')
  assert.match(code, /return chunks\(s, 'items'\)\.count$/m)
})

test('reads fields as their text and writes to their members', () => {
  const code = compile(
    [
      'on f',
      '  x = field "a"',
      '  put "b" into field "a"',
      '  put "c" into char 1 of field "a"',
      'end'
    ].join('\n')
  )
  assert.match(code, /x = member\('a'\)\.text$/m)
  assert.match(code, /putInto\(member\('a'\), 'b'\)$/m)
  assert.match(code, /putInto\(member\('a'\), 'c', \['char', 1\]\)$/m)
})

test('compiles do and go to other movies', () => {
  const code = compile('on f x\n  do x\n  go movie "m"\nend')
  assert.match(code, /doLingo\(x\)$/m)
  assert.match(code, /go\(1, 'm'\)$/m)
})

test('calls its own handlers on me, which they take as this', () => {
  const code = compile(
    'on a me\n  b me, 1\n  b(me, 2)\nend\non b me, x\n  put x\nend',
    { scriptType: 'score' }
  )
  assert.match(code, /this\.b\(1\)/)
  assert.match(code, /this\.b\(2\)/)
})

test('reads count() as the count', () => {
  const code = compile('on f l\n  return l.count()\nend')
  assert.match(code, /return l\.count$/m)
})

test('reads ilk as a property and a method of any value', () => {
  const code = compile('on f l\n  return [l.ilk, l.ilk(#list)]\nend')
  assert.match(code, /ilk\(l\), ilk\(l, symbol\('list'\)\)/)
})

test('spells names one way', () => {
  const [movieScript, behavior] = compileScripts([
    {
      name: 'Movie',
      scriptType: 'movie',
      source: 'on SetPos x\n  sprite(1).setpos(x)\nend'
    },
    {
      name: 'Behaviour',
      scriptType: 'score',
      source: [
        'property pMaxItem',
        'on mouseUp me',
        '  pMaxITem = 1',
        '  me.setPOS(pMaxItem)',
        'end'
      ].join('\n')
    }
  ])
  assert.match(movieScript.code, /sprite\(1\)\.SetPos\(x\)/)
  assert.match(behavior.code, /this\.SetPos\(this\.pMaxItem\)/)
  assert.doesNotMatch(behavior.code, /pMaxITem/)
})

test('keeps locals apart from handlers', () => {
  const code = compile(
    [
      'on scale v, n',
      '  return v * n',
      'end',
      '',
      'on grow v',
      '  scale = scale(v, 2)',
      '  date = date(2001, 1, 1)',
      '  return [scale, date]',
      'end'
    ].join('\n')
  )
  assert.match(code, /scale = movie\.scale\(v, 2\)/)
  assert.match(code, /date_ = date\(2001, 1, 1\)/)
})

test('compiles new() in scripts with their own new handler', () => {
  const code = compile(
    [
      'property pChild',
      'on new me, aValue',
      '  pChild = new(script "Child", aValue)',
      '  return me',
      'end'
    ].join('\n'),
    { scriptType: 'parent' }
  )
  assert.match(code, /this\.pChild = newObject\(script\('Child'\), aValue\)/)
})

test('compiles new() called on scripts and xtras', () => {
  const code = compile(
    [
      'on startMovie',
      '  gChild = script("Child").new(1, 2)',
      '  gFile = xtra("fileio").new()',
      'end'
    ].join('\n')
  )
  assert.match(code, /gChild = newObject\(script\('Child'\), 1, 2\)/)
  assert.match(code, /gFile = newObject\(xtra\('fileio'\)\)/)
})

test('maps lines back to Lingo', () => {
  const { code, map } = compileScripts([followMouse])[0]
  const { version, sources, sourcesContent, mappings } = map
  assert.equal(version, 3)
  assert.deepEqual(sources, ['Follow Mouse.lingo'])
  assert.equal(sourcesContent[0], followMouse.source)
  const sourceLines = decodeLines(mappings)
  const lines = code.split('\n')
  const getSourceLine = text =>
    sourceLines[lines.findIndex(line => line.trim() === text)]
  assert.equal(getSourceLine('beginSprite() {'), 5)
  assert.equal(getSourceLine('this.pSprite = sprite(this.spriteNum)'), 6)
  assert.equal(getSourceLine('this.pIndex = 1'), 11)
  assert.equal(
    getSourceLine('aDelta = subtract(getAt(the.mouseLoc, this.pIndex), 4)'),
    16
  )
})

test('compiles every script', async () => {
  for (const key of testMovieNames) {
    for (const { name, code } of compileMovie(key)) {
      await assert.doesNotReject(importModule(code), `${key}: ${name}`)
    }
  }
})

function compileMovie(key) {
  return compileScripts(
    new Movie(readTestMovie(key)).members
      .filter(member => member.type === 'script')
      .map(({ name, scriptType, source }) => ({ name, scriptType, source }))
  )
}

const dragBehavior = {
  name: 'Drag',
  scriptType: 'score',
  source: [
    'on drag me',
    '  repeat while the mouseDown',
    '    updateStage',
    '  end repeat',
    'end'
  ].join('\r')
}

test('pauses loops that wait for input', () => {
  const [{ code }] = compileScripts([dragBehavior])
  assert.match(code, /^ {4}\*drag\(\) \{$/m)
  assert.match(code, /while \(.*\) \{\n {8}yield\n {8}updateStage\(\)/)
})

test('pauses callers of pausing handlers', () => {
  const movieScript = {
    name: 'Movie',
    scriptType: 'movie',
    source: 'on enterFrame\r  sprite(1).drag()\rend'
  }
  const [, { code }] = compileScripts([dragBehavior, movieScript])
  assert.match(code, /^ {4}\*enterFrame\(\) \{$/m)
  assert.match(code, /\(yield\* runHandler\(sprite\(1\)\.drag\(\)\)\)/)
})

test('keeps pausing calls apart from the line before them', () => {
  const movieScript = {
    name: 'Movie',
    scriptType: 'movie',
    source: 'on enterFrame\r  a = 1\r  sprite(1).drag()\rend'
  }
  const [, { code }] = compileScripts([dragBehavior, movieScript])
  // Without a semicolon, the parenthesis would call the 1 before it:
  assert.match(code, /^ {6};\(yield\* runHandler\(sprite\(1\)\.drag\(\)\)\)$/m)
})

test('leaves other loops alone', () => {
  const code = compile(
    [
      'on count',
      '  repeat while i < 10',
      '    i = i + 1',
      '  end repeat',
      '  repeat with j = 1 to 3',
      '  end repeat',
      'end'
    ].join('\r')
  )
  assert.doesNotMatch(code, /\*count|yield/)
})

test('passes events on by returning pass', () => {
  const code = compile('on keyDown\r  pass\r  beep\rend')
  assert.match(code, /^ {6}return pass$/m)
})

test('pauses handlers that open files', () => {
  const code = compile(
    'on pick\r  f = new(xtra "fileio")\r  n = f.displayOpen()\rend'
  )
  assert.match(code, /^ {4}\*pick\(\) \{$/m)
  assert.match(code, /yield\* runHandler\(f\.displayOpen\(\)\)/)
})
