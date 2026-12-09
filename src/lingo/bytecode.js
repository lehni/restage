import { concat, getView, readText, writeText } from '../bytes.js'

// The compiled scripts of a movie's script members, as Director runs them and
// Shockwave keeps them without their source. Each cast's script context
// (Lctx) lists its compiled scripts (Lscr) by number, and the names they all
// share (Lnam). These chunks are big-endian in both containers.
export function readCompiledScripts(movie) {
  const { container, config, members } = movie
  const scriptsByMember = new Map()
  for (const cast of container.casts) {
    const context = getScriptContext(container, cast.number)
    if (context) {
      const names = readNames(
        container.getPayload(getNamesIndex(container, cast.number))
      )
      for (const member of members) {
        if (member.type === 'script' && member.castLib === cast.number) {
          scriptsByMember.set(
            member,
            readScript(
              container.getPayload(getScriptIndex(container, member)),
              names,
              config.directorVersion
            )
          )
        }
      }
    }
  }
  return scriptsByMember
}

// The resource index of a script member's compiled script, listed by number
// in its cast's script context:
export function getScriptIndex(container, { castLib, scriptNumber }) {
  const view = getView(getScriptContext(container, castLib))
  return view.getInt32(view.getUint16(16) + (scriptNumber - 1) * 12 + 4)
}

// Write a compiled script as Director lays it out: the header, the names of
// its properties and globals, the handler records, the bytecode, names and
// line table of each handler, the literal records and their data, and last the
// handler vector, which finds handlers by their event's position:
export function writeScript(script) {
  const { header, properties, globals, handlers, literals, names } = script
  const { step } = script
  const recordLength = step === 1 ? 46 : 42
  const chunks = [header]
  let offset = header.length
  const add = bytes => {
    const start = offset
    chunks.push(bytes)
    offset += bytes.length
    return start
  }
  const pad = () => {
    if (offset % 2) {
      add(new Uint8Array(1))
    }
  }
  const addNameList = list => {
    const bytes = new Uint8Array(list.length * 2)
    list.forEach((name, i) => {
      getView(bytes).setUint16(i * 2, names.indexOf(name))
    })
    return add(bytes)
  }
  const propertiesOffset = addNameList(properties)
  const globalsOffset = addNameList(globals)
  const records = new Uint8Array(handlers.length * recordLength)
  const recordsView = getView(records)
  const handlersOffset = add(records)
  handlers.forEach((handler, i) => {
    const record = i * recordLength
    const bytecode = writeInstructions(handler.instructions)
    const bytecodeOffset = add(bytecode)
    pad()
    const fields = [
      [0, 'Uint16', names.indexOf(handler.name)],
      [2, 'Int16', handler.vectorPosition],
      [4, 'Uint32', bytecode.length],
      [8, 'Uint32', bytecodeOffset],
      [12, 'Uint16', handler.params.length],
      [14, 'Uint32', addNameList(handler.params)],
      [18, 'Uint16', handler.locals.length],
      [20, 'Uint32', addNameList(handler.locals)],
      [24, 'Uint16', handler.globals.length],
      [26, 'Uint32', addNameList(handler.globals)],
      [30, 'Uint32', handler.sourceOffset],
      [34, 'Uint16', handler.sourceLine],
      [36, 'Uint16', handler.lineTable.length],
      [38, 'Uint32', add(handler.lineTable)],
      ...(step === 1 ? [[42, 'Uint32', handler.stackHeight]] : [])
    ]
    for (const [position, type, value] of fields) {
      recordsView[`set${type}`](record + position, value)
    }
    pad()
  })
  // Integers keep their value in place of an offset into the data:
  const literalRecords = new Uint8Array(literals.length * 8)
  const literalsView = getView(literalRecords)
  const literalsOffset = add(literalRecords)
  const dataOffset = offset
  literals.forEach((literal, i) => {
    literalsView.setUint32(i * 8, literalTypes[literal.type])
    literalsView.setInt32(
      i * 8 + 4,
      literal.type === 'integer'
        ? literal.value
        : add(writeLiteral(literal)) - dataOffset
    )
  })
  const dataLength = offset - dataOffset
  const vector = new Uint8Array(
    Math.max(0, ...handlers.map(({ vectorPosition }) => vectorPosition + 1)) * 2
  ).fill(0xff)
  handlers.forEach(({ vectorPosition }, i) => {
    if (vectorPosition >= 0) {
      getView(vector).setUint16(vectorPosition * 2, i)
    }
  })
  const vectorOffset = add(vector)
  const result = concat(chunks)
  const view = getView(result)
  view.setUint32(8, result.length)
  view.setUint32(12, result.length)
  view.setUint16(50, vector.length / 2)
  view.setUint32(52, vectorOffset)
  // The events the script handles, as bits by their vector position:
  view.setUint32(
    56,
    handlers.reduce(
      (events, { vectorPosition }) =>
        vectorPosition >= 0 ? events | (1 << vectorPosition) : events,
      0
    )
  )
  view.setUint16(60, properties.length)
  view.setUint32(62, propertiesOffset)
  view.setUint16(66, globals.length)
  view.setUint32(68, globalsOffset)
  view.setUint16(72, handlers.length)
  view.setUint32(74, handlersOffset)
  view.setUint16(78, literals.length)
  view.setUint32(80, literalsOffset)
  view.setUint32(84, dataLength)
  view.setUint32(88, dataOffset)
  return result
}

export function writeInstructions(instructions) {
  const bytes = []
  for (const { name, argument, size } of instructions) {
    bytes.push(codesByName[name] + [0, 0, 0x40, 0, 0x80][size])
    for (let i = size - 1; i >= 0; i--) {
      bytes.push((argument >> (i * 8)) & 0xff)
    }
  }
  return Uint8Array.from(bytes)
}

// The resource index of the names all scripts of a cast share (Lnam):
export function getNamesIndex(container, castLib) {
  return getView(getScriptContext(container, castLib)).getInt32(32)
}

// Lnam keeps its header, which holds the length of the names after it twice
// and their count, and the names as Pascal strings:
export function writeNames(payload, names) {
  const start = getView(payload).getUint16(16)
  const result = concat([
    payload.subarray(0, start),
    ...names.map(name => {
      const text = writeText(name)
      return concat([Uint8Array.of(text.length), text])
    })
  ])
  const view = getView(result)
  view.setUint32(8, result.length - start)
  view.setUint32(12, result.length - start)
  view.setUint16(18, names.length)
  return result
}

// The resource indices of the compiled scripts a script context lists, whose
// unused entries hold -1:
export function getContextScripts(context) {
  const view = getView(context)
  const start = view.getUint16(16)
  return Array.from(
    { length: view.getUint32(8) },
    (_, i) => view.getInt32(start + i * 12 + 4)
  ).filter(index => index >= 0)
}

// Write a script context without scripts, as Director writes those of empty
// casts: no scripts at 36, and one unused entry, which starts the chain of
// free ones at 40 and ends it:
export function writeEmptyContext(context) {
  const start = getView(context).getUint16(16)
  const result = new Uint8Array(start + 12)
  const view = getView(result)
  result.set(context.subarray(0, start))
  view.setUint32(8, 1)
  view.setUint32(12, 1)
  view.setUint16(36, 0)
  view.setUint16(40, 0)
  result.set([0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0, 0, 0xff, 0xff], start)
  return result
}

function getScriptContext(container, castLib) {
  const { id } = container.casts[castLib - 1]
  const context = container
    .getChildren(id)
    .find(({ tag }) => tag === 'Lctx' || tag === 'LctX')
  return context ? container.getPayload(context.index) : null
}

function readNames(payload) {
  const view = getView(payload)
  const names = []
  let offset = view.getUint16(16)
  for (let i = view.getUint16(18); i > 0; i--) {
    const length = payload[offset]
    names.push(readText(payload.subarray(offset + 1, offset + 1 + length)))
    offset += 1 + length
  }
  return names
}

function readScript(payload, names, directorVersion) {
  const view = getView(payload)
  // Until Director 8.5, variable and literal numbers count in steps of 8,
  // and handler records lack the stack height:
  const isRecent = directorVersion >= 1700
  const readNameList = (count, offset) =>
    Array.from(
      { length: count },
      (_, i) => names[view.getUint16(offset + i * 2)]
    )
  const literals = Array.from({ length: view.getUint16(78) }, (_, i) =>
    readLiteral(payload, view.getUint32(80) + i * 8, view.getUint32(88))
  )
  // Handler records hold their name, vector position, the length and offset
  // of their bytecode, then the counts and offsets of their arguments, locals
  // and globals, where their `on` line ends in the source and its number, the
  // length and offset of their line table, and from 8.5 the stack height:
  const handlersOffset = view.getUint32(74)
  const recordLength = isRecent ? 46 : 42
  const handlers = Array.from({ length: view.getUint16(72) }, (_, i) => {
    const record = handlersOffset + i * recordLength
    const length = view.getUint32(record + 4)
    const offset = view.getUint32(record + 8)
    const lineTableLength = view.getUint16(record + 36)
    const lineTableOffset = view.getUint32(record + 38)
    return {
      name: names[view.getUint16(record)],
      vectorPosition: view.getInt16(record + 2),
      sourceOffset: view.getUint32(record + 30),
      sourceLine: view.getUint16(record + 34),
      lineTable: payload.slice(
        lineTableOffset,
        lineTableOffset + lineTableLength
      ),
      stackHeight: isRecent ? view.getUint32(record + 42) : null,
      params: readNameList(
        view.getUint16(record + 12),
        view.getUint32(record + 14)
      ),
      locals: readNameList(
        view.getUint16(record + 18),
        view.getUint32(record + 20)
      ),
      globals: readNameList(
        view.getUint16(record + 24),
        view.getUint32(record + 26)
      ),
      instructions: readInstructions(payload.subarray(offset, offset + length))
    }
  })
  return {
    // The header's fields that don't describe the layout:
    header: payload.slice(0, view.getUint16(16)),
    compilerVersion: getCompilerVersion(handlers, directorVersion),
    properties: readNameList(view.getUint16(60), view.getUint32(62)),
    globals: readNameList(view.getUint16(66), view.getUint32(68)),
    handlers,
    literals,
    names,
    step: isRecent ? 1 : 8
  }
}

// Directors 7 and 8 compile alike, 8.5.0 pushes integers in two bytes with
// an opcode of their own, and 8.5.1 gives arguments the bytes they need,
// pushing floats in place, as MX 2004 does. 8.51 stands for 8.5.1. Movies
// keep scripts as the Director that last compiled them wrote them, so
// scripts of one movie may tell different ones:
function getCompilerVersion(handlers, directorVersion) {
  const isRecent = directorVersion >= 1700
  // Before 8.5.1, only `repeat with … in` pushes its step of 1 in 1 byte:
  const isRepeatInStep = (instructions, index) => (
    instructions[index - 1]?.name === 'extCall' ||
    instructions[index + 2]?.name === 'endRepeat'
  )
  const isCompact = (
    isRecent &&
    handlers.some(({ instructions }) =>
      instructions.some(
        ({ name, argument, size }, index) => (
          name === 'pushFloat32' ||
          name === 'pushInt8' &&
          size === 1 &&
          !(argument === 1 && isRepeatInStep(instructions, index)) ||
          size === 1 &&
          argument >= 32 &&
          !['peek', 'put', 'endRepeat'].includes(name)
        )
      )
    )
  )
  return isCompact ? 8.51 : isRecent ? 8.5 : directorVersion >= 1600 ? 8 : 7
}

// Literals are strings, integers kept in place of their offset, and floats
// as doubles or 80-bit extended numbers:
function readLiteral(payload, record, dataOffset) {
  const view = getView(payload)
  const type = view.getUint32(record)
  const offset = view.getUint32(record + 4)
  if (type === 4) {
    return { type: 'integer', value: offset | 0 }
  } else {
    const start = dataOffset + offset + 4
    const length = view.getUint32(start - 4)
    if (type === 1) {
      // Strings end in a zero byte:
      return {
        type: 'string',
        value: readText(payload.subarray(start, start + length - 1))
      }
    } else if (type === 9) {
      return {
        type: 'float',
        length,
        value:
          length === 10
            ? readExtended(payload.subarray(start, start + 10))
            : view.getFloat64(start)
      }
    } else {
      throw new Error(`Unsupported Lingo literal type: '${type}'.`)
    }
  }
}

// Strings are stored with a zero byte, padded to an even length:
function writeLiteral({ type, value, length = 8 }) {
  const bytes =
    type === 'string' ? writeText(value + '\0') : writeFloat(value, length)
  const data = new Uint8Array(4 + bytes.length + (bytes.length % 2))
  getView(data).setUint32(0, bytes.length)
  data.set(bytes, 4)
  return data
}

function readExtended(bytes) {
  const view = getView(bytes)
  const exponent = view.getUint16(0) & 0x7fff
  const mantissa = view.getUint32(2) * 2 ** 32 + view.getUint32(6)
  const sign = bytes[0] & 0x80 ? -1 : 1
  return exponent === 0 && mantissa === 0
    ? 0
    : sign * mantissa * 2 ** (exponent - 16383 - 63)
}

// Opcodes from 0x40 take an argument, of one byte up to 0x7f, two up to
// 0xbf and four above, and share their names by their lowest six bits:
function readInstructions(bytes) {
  const view = getView(bytes)
  const instructions = []
  let offset = 0
  while (offset < bytes.length) {
    const code = bytes[offset]
    const name = opcodes[code < 0x40 ? code : 0x40 + (code % 0x40)]
    // Integers push signed:
    const isSigned = name === 'pushInt8' || name === 'pushInt16'
    const argument =
      code >= 0xc0
        ? view.getInt32(offset + 1)
        : code >= 0x80
          ? isSigned
            ? view.getInt16(offset + 1)
            : view.getUint16(offset + 1)
          : code >= 0x40
            ? isSigned
              ? view.getInt8(offset + 1)
              : bytes[offset + 1]
            : null
    if (!name) {
      throw new Error(`Unknown Lingo opcode: '${code}'.`)
    }
    // The compiler chose the size of the argument:
    const size = code >= 0xc0 ? 4 : code >= 0x80 ? 2 : code >= 0x40 ? 1 : 0
    instructions.push({ offset, name, argument, size })
    offset += 1 + size
  }
  return instructions
}

const opcodes = {
  0x01: 'ret',
  0x02: 'retFactory',
  0x03: 'pushZero',
  0x04: 'mul',
  0x05: 'add',
  0x06: 'sub',
  0x07: 'div',
  0x08: 'mod',
  0x09: 'inv',
  0x0a: 'joinStr',
  0x0b: 'joinPadStr',
  0x0c: 'lt',
  0x0d: 'ltEq',
  0x0e: 'ntEq',
  0x0f: 'eq',
  0x10: 'gt',
  0x11: 'gtEq',
  0x12: 'and',
  0x13: 'or',
  0x14: 'not',
  0x15: 'containsStr',
  0x16: 'contains0Str',
  0x17: 'getChunk',
  0x18: 'hiliteChunk',
  0x19: 'ontoSpr',
  0x1a: 'intoSpr',
  0x1b: 'getField',
  0x1c: 'startTell',
  0x1d: 'endTell',
  0x1e: 'pushList',
  0x1f: 'pushPropList',
  0x21: 'swap',
  0x41: 'pushInt8',
  0x42: 'pushArgListNoRet',
  0x43: 'pushArgList',
  0x44: 'pushCons',
  0x45: 'pushSymb',
  0x46: 'pushVarRef',
  0x48: 'getGlobal2',
  0x49: 'getGlobal',
  0x4a: 'getProp',
  0x4b: 'getParam',
  0x4c: 'getLocal',
  0x4e: 'setGlobal2',
  0x4f: 'setGlobal',
  0x50: 'setProp',
  0x51: 'setParam',
  0x52: 'setLocal',
  0x53: 'jmp',
  0x54: 'endRepeat',
  0x55: 'jmpIfZ',
  0x56: 'localCall',
  0x57: 'extCall',
  0x58: 'objCallV4',
  0x59: 'put',
  0x5a: 'putChunk',
  0x5b: 'deleteChunk',
  0x5c: 'get',
  0x5d: 'set',
  0x5f: 'getMovieProp',
  0x60: 'setMovieProp',
  0x61: 'getObjProp',
  0x62: 'setObjProp',
  0x63: 'tellCall',
  0x64: 'peek',
  0x65: 'pop',
  0x66: 'theBuiltin',
  0x67: 'objCall',
  0x6d: 'pushChunkVarRef',
  0x6e: 'pushInt16',
  0x6f: 'pushInt32',
  0x70: 'getChainedProp',
  0x71: 'pushFloat32',
  0x72: 'getTopLevelProp',
  0x73: 'newObj'
}

const codesByName = Object.fromEntries(
  Object.entries(opcodes).map(([code, name]) => [name, Number(code)])
)

const literalTypes = { string: 1, integer: 4, float: 9 }

// Doubles, or 80-bit extended numbers with the double's exponent widened and
// its fraction behind an explicit 1:
function writeFloat(value, length) {
  const bytes = new Uint8Array(length)
  const view = getView(bytes)
  if (length === 8) {
    view.setFloat64(0, value)
  } else if (value !== 0) {
    const double = getView(new Uint8Array(8))
    double.setFloat64(0, value)
    const bits = double.getBigUint64(0)
    const exponent = Number((bits >> 52n) & 0x7ffn) - 1023
    view.setUint16(0, (value < 0 ? 0x8000 : 0) | (exponent + 16383))
    view.setBigUint64(2, (1n << 63n) | ((bits & 0xfffffffffffffn) << 11n))
  }
  return bytes
}
