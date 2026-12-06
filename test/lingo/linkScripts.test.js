import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileScripts } from '../../src/lingo/compile.js'
import { linkScripts } from '../../src/lingo/linkScripts.js'
import * as values from '../../src/lingo/values.js'

const { equals, float, list, string } = values

function link(...scripts) {
  return linkScripts(
    compileScripts(
      scripts.map(([name, scriptType, lines]) => ({
        name,
        scriptType,
        source: lines.join('\n')
      }))
    )
  )
}

function assertEquals(actual, expected) {
  assert.ok(
    equals(actual, expected),
    `${string(actual)} should equal ${string(expected)}`
  )
}

test('runs movie handlers', async () => {
  const { lingo } = await link([
    'Vectors',
    'movie',
    [
      'global gScale',
      '',
      'on cross v, w',
      '  return [v[2] * w[3] - v[3] * w[2], v[3] * w[1] - v[1] * w[3], \u{ac}',
      '    v[1] * w[2] - v[2] * w[1]]',
      'end',
      '',
      'on norm v',
      '  return v / sqrt(float(v[1] * v[1] + v[2] * v[2] + v[3] * v[3]))',
      'end',
      '',
      'on scaled v',
      '  return v * gScale',
      'end'
    ]
  ])
  const { movie, globals } = lingo
  assertEquals(movie.cross(list(1, 0, 0), list(0, 1, 0)), list(0, 0, 1))
  assert.equal(string(movie.norm(list(3, 0, 4))), '[0.6000, 0.0000, 0.8000]')
  assertEquals(movie.norm(list(0, 0, 2)), list(float(0), float(0), float(1)))
  globals.gScale = 2
  assertEquals(movie.scaled(list(1, 2)), list(2, 4))
})

test('finds the first movie handler of a name', async () => {
  const { lingo } = await link(
    ['First', 'movie', ['on answer', '  return 1', 'end']],
    ['Second', 'movie', ['on answer', '  return 2', 'end']]
  )
  assert.equal(lingo.movie.answer(), 1)
})

test('makes objects with new()', async () => {
  const { lingo, scripts } = await link([
    'Counter',
    'parent',
    [
      'property pCount',
      '',
      'on new me, aStart',
      '  pCount = aStart',
      '  return me',
      'end',
      '',
      'on increment me',
      '  pCount = pCount + 1',
      '  return pCount',
      'end'
    ]
  ])
  const counter = lingo.newObject(scripts.counter, 41)
  assert.equal(counter.increment(), 42)
  assert.equal(lingo.script('COUNTER'), scripts.counter)
})

function linkShapes() {
  return link(
    [
      'Shape',
      'parent',
      [
        'property pName',
        '',
        'on new me, aName',
        '  pName = aName',
        '  return me',
        'end',
        '',
        'on describe me',
        '  return "shape" && pName',
        'end',
        '',
        'on getSelf me',
        '  return me',
        'end',
        '',
        'on describeArea me',
        '  return pName && me.area()',
        'end'
      ]
    ],
    [
      'Square',
      'parent',
      [
        'property ancestor, pSize',
        '',
        'on new me',
        '  ancestor = new(script "Shape", "square")',
        '  pSize = 2',
        '  return me',
        'end',
        '',
        'on area me',
        '  return pSize * pSize',
        'end'
      ]
    ]
  )
}

test('calls inherited handlers', async () => {
  const { lingo, scripts } = await linkShapes()
  const square = lingo.newObject(scripts.square)
  assert.equal(square.area(), 4)
  assert.equal(square.describe(), 'shape square')
  assert.ok('describe' in square)
})

test('runs inherited handlers with the child as me', async () => {
  const { lingo, scripts } = await linkShapes()
  const square = lingo.newObject(scripts.square)
  assert.equal(square.getSelf(), square)
  // So the ancestor reaches the child's handlers, and its own properties:
  assert.equal(square.describeArea(), 'square 4')
})

test('writes undeclared properties to the ancestor', async () => {
  const { lingo, scripts } = await linkShapes()
  const square = lingo.newObject(scripts.square)
  square.pName = 'box'
  assert.equal(square.ancestor.pName, 'box')
  assert.equal(square.describe(), 'shape box')
  square.pSize = 3
  assert.equal(square.area(), 9)
})

test('reports what the runtime must provide', async () => {
  const { missing } = await link([
    'Follow',
    'score',
    [
      'on prepareFrame me',
      '  sprite(me.spriteNum).loc = the mouseLoc',
      'end'
    ]
  ])
  assert.deepEqual(missing.Follow.sort(), ['sprite', 'the'])
})

test('tells whether objects have handlers', async () => {
  const { lingo } = await linkShapes()
  const square = lingo.newObject(lingo.script('Square'))
  assert.equal(square.handler(lingo.symbol('area')), true)
  assert.equal(square.handler(lingo.symbol('describe')), true)
  assert.equal(square.handler(lingo.symbol('nope')), false)
})

test('runs pausing handlers step by step', async () => {
  // A loop that doesn't pause would spin forever, so we fail it instead:
  let reads = 0
  let isMouseDown = true
  const the = {
    get mouseDown() {
      if (++reads > 100) {
        throw new Error('The loop did not pause.')
      }
      return isMouseDown
    }
  }
  const compiled = compileScripts([
    {
      name: 'Drag',
      scriptType: 'score',
      source: 'on drag me\r  repeat while the mouseDown\r  end repeat\rend'
    }
  ])
  const { scripts } = await linkScripts(compiled, { the })
  const steps = new scripts.drag().drag()
  assert.equal(steps.next().done, false)
  assert.equal(steps.next().done, false)
  isMouseDown = false
  assert.equal(steps.next().done, true)
})
