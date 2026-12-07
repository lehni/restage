import { getView, readText } from '../bytes.js'

// The compiled scripts of a movie's script members, as Director runs them and
// Shockwave keeps them without their source. Each cast's script context
// (Lctx) lists its compiled scripts (Lscr) by number, and the names they all
// share (Lnam). These chunks are big-endian in both containers.
export function readCompiledScripts(movie) {
  const { container, config, members } = movie
  // Until Director 8.5, variable and literal numbers count in steps of 8,
  // and handler records lack the stack height:
  const isRecent = config.directorVersion >= 1700
  const scriptsByMember = new Map()
  for (const cast of container.casts) {
    const context = getScriptContext(container, cast.number)
    if (context) {
      // The names all scripts share (Lnam):
      const names = readNames(
        container.getPayload(getView(context).getInt32(32))
      )
      for (const member of members) {
        if (member.type === 'script' && member.castLib === cast.number) {
          scriptsByMember.set(
            member,
            readScript(
              container.getPayload(getScriptIndex(container, member)),
              names,
              isRecent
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

function readScript(payload, names, isRecent) {
  const view = getView(payload)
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
  // and globals, two unknowns, the line table and from 8.5 the stack height:
  const handlersOffset = view.getUint32(74)
  const recordLength = isRecent ? 46 : 42
  const handlers = Array.from({ length: view.getUint16(72) }, (_, i) => {
    const record = handlersOffset + i * recordLength
    const length = view.getUint32(record + 4)
    const offset = view.getUint32(record + 8)
    return {
      name: names[view.getUint16(record)],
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
    properties: readNameList(view.getUint16(60), view.getUint32(62)),
    globals: readNameList(view.getUint16(66), view.getUint32(68)),
    handlers,
    literals,
    names,
    step: isRecent ? 1 : 8
  }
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
    instructions.push({ offset, name, argument })
    offset += code >= 0xc0 ? 5 : code >= 0x80 ? 3 : code >= 0x40 ? 2 : 1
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
