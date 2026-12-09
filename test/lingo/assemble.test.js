import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { readCompiledScripts, writeScript } from '../../src/lingo/bytecode.js'
import { assembleScript } from '../../src/lingo/assemble.js'
import { decompileScript } from '../../src/lingo/decompile.js'
import { readTestMovie } from '../helpers/movies.js'

// The same scripts, compiled by Director 7, 8, 8.5 and MX 2004:
const movies = ['scripts-7', 'scripts-8', 'scripts', 'scripts-mx']

test('compiles scripts to the bytes Director wrote', () => {
  for (const key of movies) {
    const movie = new Movie(readTestMovie(key))
    for (const [member, compiled] of readCompiledScripts(movie)) {
      const { header, names, compilerVersion } = compiled
      const script = assembleScript(member.source, {
        names: [...names],
        compilerVersion
      })
      assert.deepEqual(
        Buffer.from(writeScript({ ...script, header })),
        Buffer.from(writeScript(shareLiterals(compiled))),
        `${key}: ${member.name}`
      )
    }
  }
})

test('recompiles decompiled scripts as Director compiled them', () => {
  for (const key of movies) {
    const movie = new Movie(readTestMovie(key))
    for (const [member, compiled] of readCompiledScripts(movie)) {
      const { header, names, compilerVersion } = compiled
      const script = assembleScript(decompileScript(compiled), {
        names: [...names],
        compilerVersion
      })
      // Decompiled sources are laid out differently, so their handlers point
      // to other places in the source:
      const handlers = script.handlers.map((handler, index) => {
        const { sourceOffset, sourceLine, lineTable } = compiled.handlers[index]
        return { ...handler, sourceOffset, sourceLine, lineTable }
      })
      assert.deepEqual(
        Buffer.from(writeScript({ ...script, handlers, header })),
        Buffer.from(writeScript(shareLiterals(compiled))),
        `${key}: ${member.name}`
      )
    }
  }
})

test('decompiles tells of several statements', () => {
  const source = 'on test\n  tell x\n    a()\n    b()\n  end tell\nend\n'
  const script = assembleScript(source, { names: [], compilerVersion: 8.51 })
  assert.equal(decompileScript(script), source)
})

test('calls methods of properties through getChainedProp in MX 2004', () => {
  const getNames = compilerVersion =>
    assembleScript('on test\n  a.b.c()\nend', { names: [], compilerVersion })
      .handlers[0].instructions.map(({ name }) => name)
  assert.ok(getNames(8.51).includes('getChainedProp'))
  assert.ok(!getNames(8.5).includes('getChainedProp'))
})

test('puts jumps on the line where the statement before them starts', () => {
  // The jump over the else belongs to the assignment, not to its continuation:
  const source =
    'on test\n  if x then\n    y = [1, \\\n      2]\n  else\n    y = 0\n  end if\nend'
  const [{ lineTable }] = assembleScript(source, {
    names: [],
    compilerVersion: 8.51
  }).handlers
  assert.equal(lineTable[2], 0)
})

test('counts cast libraries', () => {
  const source = 'on test\n  x = the number of castLibs\nend\n'
  const script = assembleScript(source, { names: [], compilerVersion: 8.51 })
  assert.equal(decompileScript(script), source)
})

test('sets the items of properties without a result in MX 2004', () => {
  const getArgList = compilerVersion =>
    assembleScript('on test\n  a.b[1] = 2\nend', { names: [], compilerVersion })
      .handlers[0].instructions.find(({ name }) =>
        name.startsWith('pushArgList')
      ).name
  assert.deepEqual(
    [getArgList(8), getArgList(8.51)],
    ['pushArgList', 'pushArgListNoRet']
  )
})

test('counts what properties take from the stack from 8.5.1', () => {
  const source =
    'on test\n  x = the number of members of castLib "a"\n  y = [1, 2]\nend'
  const [{ stackHeight }] = assembleScript(source, {
    names: [],
    compilerVersion: 8.51
  }).handlers
  assert.equal(stackHeight, 3)
})

test('counts the subject of a case after returns from inside it', () => {
  const source =
    'on test\n  case x of\n    1: return 1\n  end case\n  y = [1, 2, 3]\nend'
  const [{ stackHeight }] = assembleScript(source, {
    names: [],
    compilerVersion: 8.51
  }).handlers
  assert.equal(stackHeight, 4)
})

test('reads fields with getField', () => {
  assert.deepEqual(
    getInstructionNames('on test\n  x = field "a"\nend'),
    ['pushCons', 'pushZero', 'getField', 'setLocal', 'ret']
  )
})

test('calls handlers of the script itself inside tells', () => {
  const names = getInstructionNames(
    'on test\n  tell x\n    y = other()\n  end tell\nend\non other\nend'
  )
  assert.ok(names.includes('localCall') && !names.includes('tellCall'))
})

test('plays done without arguments', () => {
  assert.deepEqual(getInstructionNames('on test\n  play done\nend'), [
    'pushArgListNoRet',
    'extCall',
    'ret'
  ])
})

test('gets the stage edges, the time and the mouse buttons from built-ins', () => {
  for (const name of [
    'stageLeft', 'stageTop', 'stageRight', 'stageBottom', 'time', 'stillDown',
    'mouseUp'
  ]) {
    assert.deepEqual(getInstructionNames(`on test\n  x = the ${name}\nend`), [
      'pushArgList',
      'theBuiltin',
      'setLocal',
      'ret'
    ])
  }
})

test('sets properties of sounds after their channel', () => {
  assert.deepEqual(
    getInstructionNames('on test\n  the volume of sound 1 = 0\nend', 7),
    ['pushInt8', 'pushZero', 'pushInt8', 'set', 'ret']
  )
})

test('gets properties without a number from their object', () => {
  assert.deepEqual(
    getInstructionNames('on test\n  x = the number of castLib "a"\nend'),
    ['pushCons', 'pushArgList', 'extCall', 'getObjProp', 'setLocal', 'ret']
  )
})

test('gets the last key from a built-in', () => {
  assert.deepEqual(getInstructionNames('on test\n  x = the lastKey\nend', 7), [
    'pushArgList',
    'theBuiltin',
    'setLocal',
    'ret'
  ])
})

test('compares cases with constants', () => {
  const names = getInstructionNames(
    'on test\n  case x of\n    return, enter: y = 1\n  end case\nend'
  )
  assert.equal(names.filter(name => name === 'pushCons').length, 2)
})

test('gets top level properties in MX 2004', () => {
  assert.deepEqual(getInstructionNames('on test\n  x = _system\nend'), [
    'getTopLevelProp',
    'setLocal',
    'ret'
  ])
})

test('places event handlers in the handler vector', () => {
  const source = [
    'keyUp', 'timeout', 'mouseStillDown', 'idle', 'stepMovie',
    'activateWindow', 'deactivateWindow', 'closeWindow', 'openWindow',
    'moveWindow', 'zoomWindow', 'resizeWindow', 'rightMouseDown',
    'rightMouseUp', 'beginSprite', 'mouseUpOutside'
  ]
    .map(name => `on ${name}\nend`)
    .join('\n')
  const { handlers } = assembleScript(source, {
    names: [],
    compilerVersion: 8.51
  })
  assert.deepEqual(
    handlers.map(({ vectorPosition }) => vectorPosition),
    [3, 4, 6, 10, 13, 16, 17, 18, 19, 20, 21, 22, 23, 24, -1, -1]
  )
})

// From 8.5.1 Director shares literals, but MX 2004 now and then stores one
// again that it already has, in a way its source doesn't decide. We always
// share them, so we compare with its scripts with their literals shared:
function shareLiterals(script) {
  if (script.compilerVersion >= 8.51) {
    const literals = []
    const indexes = script.literals.map(literal => {
      const index = literals.findIndex(
        other => other.type === literal.type && other.value === literal.value
      )
      return index >= 0 ? index : literals.push(literal) - 1
    })
    const handlers = script.handlers.map(handler => ({
      ...handler,
      instructions: handler.instructions.map(instruction =>
        instruction.name === 'pushCons'
          ? { ...instruction, argument: indexes[instruction.argument] }
          : instruction
      )
    }))
    return { ...script, literals, handlers }
  } else {
    return script
  }
}

function getInstructionNames(source, compilerVersion = 8.51) {
  return assembleScript(source, { names: [], compilerVersion })
    .handlers[0].instructions.map(({ name }) => name)
}
