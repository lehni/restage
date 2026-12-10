import { getChunkCount, getLastChunk } from './parse.js'

// Turn compiled Lingo back into source, as Shockwave movies only keep the
// bytecode. The handlers become the nodes that parseScript() produces, and
// printing them gives Lingo that it reads back the same.

export const binaryOperators = {
  mul: '*',
  add: '+',
  sub: '-',
  div: '/',
  mod: 'mod',
  joinStr: '&',
  joinPadStr: '&&',
  lt: '<',
  ltEq: '<=',
  ntEq: '<>',
  eq: '=',
  gt: '>',
  gtEq: '>=',
  and: 'and',
  or: 'or',
  containsStr: 'contains',
  contains0Str: 'starts'
}

// The names of `the` properties by their kind and number, as `get` and `set`
// address them:
export const movieProperties = [
  'floatPrecision', 'mouseDownScript', 'mouseUpScript', 'keyDownScript',
  'keyUpScript', 'timeoutScript', 'short time', 'abbr time', 'long time',
  'short date', 'abbr date', 'long date'
]
export const spriteProperties = [
  null,
  'type',
  'backColor',
  'bottom',
  'castNum',
  'constraint',
  'cursor',
  'foreColor',
  'height',
  'immediate',
  'ink',
  'left',
  'lineSize',
  'locH',
  'locV',
  'movieRate',
  'movieTime',
  'pattern',
  'puppet',
  'right',
  'startTime',
  'stopTime',
  'stretch',
  'top',
  'trails',
  'visible',
  'volume',
  'width',
  'blend',
  'scriptNum',
  'moveableSprite',
  'editableText',
  'scoreColor',
  'loc',
  'rect',
  'memberNum',
  'castLibNum',
  'member',
  'scriptInstanceList',
  'currentTime',
  'mostRecentCuePoint',
  'tweened',
  'name'
]
export const animationProperties = [
  null,
  'beepOn',
  'buttonStyle',
  'centerStage',
  'checkBoxAccess',
  'checkboxType',
  'colorDepth',
  'colorQD',
  'exitLock',
  'fixStageSize',
  'fullColorPermit',
  'imageDirect',
  'doubleClick',
  'key',
  'lastClick',
  'lastEvent',
  'keyCode',
  'lastKey',
  'lastRoll',
  'timeoutLapsed',
  'multiSound',
  'pauseState',
  'quickTimePresent',
  'selEnd',
  'selStart',
  'soundEnabled',
  'soundLevel',
  'stageColor',
  null,
  'switchColorDepth',
  'timeoutKeyDown',
  'timeoutLength',
  'timeoutMouse',
  'timeoutPlay',
  'timer',
  'preLoadRAM',
  'videoForWindowsPresent',
  'netPresent',
  'safePlayer',
  'soundKeepDevice',
  'soundMixMedia'
]
export const memberProperties = [
  null,
  'name',
  'text',
  'textStyle',
  'textFont',
  'textHeight',
  'textAlign',
  'textSize',
  'picture',
  'hilite',
  'number',
  'size',
  'loop',
  'duration',
  'controller',
  'directToStage',
  'sound',
  'foreColor',
  'backColor',
  'type'
]
export const putPositions = [null, 'into', 'after', 'before']
export const chunkKinds = ['char', 'word', 'item', 'line']
const putPositionsByMethod = {
  setcontents: 'into',
  setcontentsafter: 'after',
  setcontentsbefore: 'before'
}
// Constants that compile as calls without arguments:
const constantCalls = ['pi', 'void', 'space', 'tab', 'empty', 'quote']

export function decompileScript(script) {
  return printScript({
    properties: script.properties,
    globals: script.globals,
    handlers: script.handlers.map(handler =>
      new HandlerDecompiler(handler, script).decompile()
    )
  })
}

class HandlerDecompiler {
  constructor(handler, script) {
    this.handler = handler
    this.script = script
    this.instructions = handler.instructions
    this.indexByOffset = new Map(
      this.instructions.map(({ offset }, index) => [offset, index])
    )
    this.stack = []
    // The instructions that only run loops, which their statements replace:
    this.skipped = new Set()
    this.loopsByIndex = new Map()
    this.findLoops()
  }

  decompile() {
    const { name, params, globals } = this.handler
    const body = this.decompileBlock(0, this.instructions.length, null)
    return { type: 'Handler', name, params, globals, body }
  }

  getIndex(offset) {
    return this.indexByOffset.get(offset)
  }

  getJumpIndex({ offset, argument }) {
    return this.getIndex(offset + argument)
  }

  pop() {
    if (this.stack.length) {
      return this.stack.pop()
    } else {
      throw new Error(`Unable to decompile '${this.handler.name}'.`)
    }
  }

  // All loops jump out with a jmpIfZ that lands right after an endRepeat
  // jumping back before it. Counting loops add their counter around that,
  // and `repeat with x in list` keeps the list, its count and the index on
  // the stack:
  findLoops() {
    const { instructions } = this
    instructions.forEach((instruction, index) => {
      if (instruction.name === 'jmpIfZ') {
        const endIndex = this.getJumpIndex(instruction)
        const endRepeat = instructions[endIndex - 1]
        if (
          endRepeat?.name === 'endRepeat' &&
          endRepeat.offset - endRepeat.argument <= instruction.offset
        ) {
          const startIndex = this.getIndex(
            endRepeat.offset - endRepeat.argument
          )
          this.loopsByIndex.set(
            index,
            this.isRepeatIn(index, endIndex)
              ? this.createRepeatIn(index, endIndex)
              : this.isRepeatWith(index, startIndex, endIndex)
                ? this.createRepeatWith(index, startIndex, endIndex)
                : {
                    type: 'RepeatWhile',
                    bodyEnd: endIndex - 1,
                    nextIndex: endIndex - 1,
                    exitIndex: endIndex,
                    endIndex
                  }
          )
        }
      }
    })
  }

  matches(index, name, argument) {
    const instruction = this.instructions[index]
    return (
      instruction?.name === name &&
      (argument === undefined || instruction.argument === argument)
    )
  }

  isRepeatIn(index, endIndex) {
    const isCall = (index, name) => (
      this.matches(index, 'extCall') &&
      this.script.names[this.instructions[index].argument] === name
    )
    return (
      this.matches(index - 7, 'peek', 0) &&
      this.matches(index - 6, 'pushArgList', 1) &&
      isCall(index - 5, 'count') &&
      this.isInteger(index - 4, 1) &&
      this.matches(index - 3, 'peek', 0) &&
      this.matches(index - 2, 'peek', 2) &&
      this.matches(index - 1, 'ltEq') &&
      this.matches(index + 1, 'peek', 2) &&
      this.matches(index + 2, 'peek', 1) &&
      this.matches(index + 3, 'pushArgList', 2) &&
      isCall(index + 4, 'getAt') &&
      this.isSet(index + 5) &&
      this.isInteger(endIndex - 3, 1) &&
      this.matches(endIndex - 2, 'add') &&
      this.matches(endIndex, 'pop', 3)
    )
  }

  createRepeatIn(index, endIndex) {
    for (const offset of [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5]) {
      this.skipped.add(index + offset)
    }
    return {
      type: 'RepeatIn',
      variable: this.getVariableName(this.instructions[index + 5]),
      bodyStart: index + 6,
      bodyEnd: endIndex - 3,
      nextIndex: endIndex - 3,
      exitIndex: endIndex,
      endIndex: endIndex + 1
    }
  }

  // `repeat with i = a to b` sets i, compares it to b and counts it up:
  isRepeatWith(index, startIndex, endIndex) {
    const set = this.instructions[startIndex - 1]
    const step = this.matches(index - 1, 'ltEq') ? 1 : -1
    return (
      (this.matches(index - 1, 'ltEq') || this.matches(index - 1, 'gtEq')) &&
      this.isSet(startIndex - 1) &&
      this.isGetOf(startIndex, set) &&
      this.isInteger(endIndex - 5, step) &&
      this.isGetOf(endIndex - 4, set) &&
      this.matches(endIndex - 3, 'add') &&
      this.matches(endIndex - 2, set.name, set.argument)
    )
  }

  createRepeatWith(index, startIndex, endIndex) {
    for (const skippedIndex of [startIndex - 1, startIndex, index - 1]) {
      this.skipped.add(skippedIndex)
    }
    return {
      type: 'RepeatWith',
      variable: this.getVariableName(this.instructions[startIndex - 1]),
      down: this.matches(index - 1, 'gtEq'),
      bodyEnd: endIndex - 5,
      nextIndex: endIndex - 5,
      exitIndex: endIndex,
      endIndex
    }
  }

  // Integers push in as many bytes as they need, or as the compiler chose:
  isInteger(index, value) {
    return ['pushInt8', 'pushInt16', 'pushInt32'].some(name =>
      this.matches(index, name, value)
    )
  }

  isSet(index) {
    return ['setGlobal', 'setGlobal2', 'setProp', 'setParam', 'setLocal']
      .some(name => this.matches(index, name))
  }

  isGetOf(index, set) {
    const name = set.name.replace(/^set/, 'get')
    return this.matches(index, name, set.argument)
  }

  getVariableName({ name, argument }) {
    const { names, step } = this.script
    const { params, locals } = this.handler
    return name.endsWith('Param')
      ? params[argument / step]
      : name.endsWith('Local')
        ? locals[argument / step]
        : names[argument]
  }

  getVariable(instruction) {
    const name = this.getVariableName(instruction)
    return name.toLowerCase() === 'me'
      ? { type: 'Me' }
      : { type: 'Identifier', name }
  }

  decompileBlock(start, end, loop) {
    const body = []
    let index = start
    while (index < end) {
      index = this.decompileInstruction(index, end, loop, body)
    }
    return body
  }

  // Decompile the instruction at `index` into an expression on the stack or
  // statements in `body`, and return the index of the next one:
  decompileInstruction(index, end, loop, body) {
    const instruction = this.instructions[index]
    const { name, argument } = instruction
    const { names, literals, step } = this.script
    const push = expression => {
      this.stack.push(expression)
      return index + 1
    }
    const add = statement => {
      body.push(statement)
      return index + 1
    }
    if (this.skipped.has(index)) {
      return index + 1
    } else if (name in binaryOperators) {
      const right = this.pop()
      const left = this.pop()
      return push({
        type: 'Binary',
        operator: binaryOperators[name],
        left,
        right
      })
    }
    switch (name) {
      case 'ret':
      case 'retFactory':
        return index === this.instructions.length - 1
          ? index + 1
          : add({ type: 'Exit' })
      case 'pushZero':
        return push({ type: 'Number', value: 0, isFloat: false })
      case 'pushInt8':
      case 'pushInt16':
      case 'pushInt32':
        return push({ type: 'Number', value: argument, isFloat: false })
      case 'pushFloat32': {
        const view = new DataView(new ArrayBuffer(4))
        view.setInt32(0, argument)
        return push({
          type: 'Number',
          value: view.getFloat32(0),
          isFloat: true
        })
      }
      case 'pushCons': {
        const { type, value } = literals[argument / step]
        return push(
          type === 'string'
            ? { type: 'String', value }
            : { type: 'Number', value, isFloat: type === 'float' }
        )
      }
      case 'pushSymb':
        return push({ type: 'Symbol', name: names[argument] })
      case 'pushVarRef':
        return push({ type: 'Identifier', name: names[argument] })
      case 'inv':
        return push({ type: 'Unary', operator: '-', operand: this.pop() })
      case 'not':
        return push({ type: 'Unary', operator: 'not', operand: this.pop() })
      case 'pushArgList':
      case 'pushArgListNoRet': {
        const items = this.stack.splice(this.stack.length - argument)
        return push({
          type: 'ArgList',
          items,
          isStatement: name === 'pushArgListNoRet'
        })
      }
      case 'pushList':
        return push({ type: 'List', items: this.pop().items })
      case 'pushPropList': {
        const { items } = this.pop()
        const entries = []
        for (let i = 0; i < items.length; i += 2) {
          entries.push([items[i], items[i + 1]])
        }
        return push({ type: 'PropList', entries })
      }
      case 'swap':
        this.stack.push(this.pop(), this.pop())
        return index + 1
      case 'getGlobal':
      case 'getGlobal2':
      case 'getProp':
      case 'getParam':
      case 'getLocal':
      case 'getTopLevelProp':
        return push(this.getVariable(instruction))
      case 'setGlobal':
      case 'setGlobal2':
      case 'setProp':
      case 'setParam':
      case 'setLocal':
        return add({
          type: 'Assign',
          target: this.getVariable(instruction),
          value: this.pop()
        })
      case 'getMovieProp':
        return push({ type: 'The', name: names[argument], of: null })
      case 'setMovieProp':
        return add({
          type: 'Assign',
          target: { type: 'The', name: names[argument], of: null },
          value: this.pop()
        })
      case 'theBuiltin':
        this.pop()
        return push({ type: 'The', name: names[argument], of: null })
      case 'getObjProp':
      case 'getChainedProp':
        return push({
          type: 'Property',
          object: this.pop(),
          name: names[argument]
        })
      case 'setObjProp': {
        const value = this.pop()
        return add({
          type: 'Assign',
          target: {
            type: 'Property',
            object: this.pop(),
            name: names[argument]
          },
          value
        })
      }
      case 'get':
        return push(this.getProperty(argument, this.pop().value))
      case 'set': {
        const id = this.pop().value
        const value = this.pop()
        return add({
          type: 'Assign',
          target: this.getProperty(argument, id),
          value
        })
      }
      case 'getChunk':
        return push(this.getChunk(this.pop()))
      case 'getField':
        return push(this.getMember('field'))
      case 'pushChunkVarRef':
        return push(this.getReference(argument))
      case 'put': {
        const target = this.getReference(argument & 15)
        return add({
          type: 'Put',
          value: this.pop(),
          position: putPositions[argument >> 4],
          target
        })
      }
      case 'putChunk': {
        const target = this.getChunk(this.getReference(argument & 15))
        return add({
          type: 'Put',
          value: this.pop(),
          position: putPositions[argument >> 4],
          target
        })
      }
      case 'hiliteChunk':
        return add({
          type: 'Call',
          expression: {
            type: 'CallExpression',
            callee: 'hilite',
            args: [this.getChunk(this.getMember('field'))]
          }
        })
      case 'deleteChunk':
        return add({
          type: 'Delete',
          target: this.getChunk(
            this.getReference(argument, this.script.step)
          )
        })
      case 'localCall':
        return this.call(
          this.script.handlers[argument].name,
          this.pop(),
          push,
          add
        )
      case 'extCall':
      case 'tellCall':
        return this.call(names[argument], this.pop(), push, add)
      case 'objCall':
        return this.callMethod(names[argument], this.pop(), push, add)
      case 'startTell': {
        const target = this.pop()
        const endIndex = this.instructions.findIndex(
          (instruction, i) => i > index && instruction.name === 'endTell'
        )
        const tellBody = this.decompileBlock(index + 1, endIndex, loop)
        body.push({ type: 'Tell', target, body: tellBody })
        return endIndex + 1
      }
      case 'jmpIfZ':
        return this.loopsByIndex.has(index)
          ? this.decompileLoop(index, body)
          : this.decompileIf(index, end, loop, body)
      case 'jmp': {
        const target = this.getJumpIndex(instruction)
        if (loop && target === loop.exitIndex) {
          return add({ type: 'ExitRepeat' })
        } else if (loop && target === loop.nextIndex) {
          return add({ type: 'NextRepeat' })
        } else {
          throw new Error(`Unable to decompile jump at '${index}'.`)
        }
      }
      case 'peek':
        return this.decompileCase(index, loop, body)
      case 'pop':
        // Exits from inside a case drop its subject first:
        return index + 1
      default:
        throw new Error(`Unsupported Lingo opcode: '${name}'.`)
    }
  }

  call(name, { items, isStatement }, push, add) {
    const expression = { type: 'CallExpression', callee: name, args: items }
    const word = name.toLowerCase()
    return !isStatement
      ? push(expression)
      : word === 'return'
        ? add({ type: 'Return', value: items[0] ?? null })
        : word === 'put' && items.length === 1
          ? add({ type: 'Put', value: items[0], position: null, target: null })
          : add({ type: 'Call', expression })
  }

  // Methods called on objects, with `list[i]`, `list[i] = x`,
  // `object.prop[i]` and `object.prop[i..j] = x` as their short forms, which
  // the compiler turns into calls that return even as statements:
  callMethod(name, { items, isStatement }, push, add) {
    const [object, ...args] = items
    const word = name.toLowerCase()
    const getPropertyIndex = ([symbol, index, end = null]) =>
      chunkKinds.includes(symbol.name.toLowerCase())
        ? {
            type: 'Chunk',
            object,
            kind: symbol.name.toLowerCase(),
            index,
            end,
            isDotSyntax: true
          }
        : {
            type: 'Index',
            object: { type: 'Property', object, name: symbol.name },
            index,
            end
          }
    const isPropertyCall = (min, max) => (
      args[0]?.type === 'Symbol' && args.length >= min && args.length <= max
    )
    if (word === 'getat' && args.length === 1) {
      return push({ type: 'Index', object, index: args[0], end: null })
    } else if (word === 'setat' && args.length === 2) {
      return add({
        type: 'Assign',
        target: { type: 'Index', object, index: args[0], end: null },
        value: args[1]
      })
    } else if (
      (word === 'getprop' || word === 'getpropref') &&
      isPropertyCall(2, 3)
    ) {
      return push(getPropertyIndex(args))
    } else if (word === 'setprop' && isPropertyCall(3, 4)) {
      return add({
        type: 'Assign',
        target: getPropertyIndex(args.slice(0, -1)),
        value: args.at(-1)
      })
    } else if (word === 'count' && isPropertyCall(1, 1)) {
      return push({
        type: 'Property',
        object: { type: 'Property', object, name: args[0].name },
        name: 'count'
      })
    } else if (word in putPositionsByMethod && args.length === 1) {
      return add({
        type: 'Put',
        value: args[0],
        position: putPositionsByMethod[word],
        target: object
      })
    } else if (word === 'delete' && !args.length && object.type === 'Chunk') {
      return add({ type: 'Delete', target: object })
    } else {
      const expression = { type: 'MethodCall', object, name, args }
      return isStatement
        ? add({ type: 'Call', expression })
        : push(expression)
    }
  }

  // The kinds of `the` properties that `get` and `set` address, with what
  // they belong to on the stack:
  getProperty(type, id) {
    if (type === 0x00 && id < movieProperties.length) {
      return { type: 'The', name: movieProperties[id], of: null }
    } else if (type === 0x00 && id - 11 <= chunkKinds.length) {
      // `the last char of s` follows the movie's properties:
      return getLastChunk(this.pop(), chunkKinds[id - 12])
    } else if (type === 0x01 && id >= 1 && id <= chunkKinds.length) {
      // `the number of lines of s`, as `s.line.count`:
      return getChunkCount(this.pop(), chunkKinds[id - 1])
    } else if (type === 0x04) {
      return this.getThe('volume', 'sound', [this.pop()])
    } else if (type === 0x06) {
      return this.getThe(spriteProperties[id], 'sprite', [this.pop()])
    } else if (type === 0x07) {
      return { type: 'The', name: animationProperties[id], of: null }
    } else if (type === 0x08 && id === 0x04) {
      return {
        type: 'The',
        name: 'number',
        of: { type: 'Identifier', name: 'castLibs' }
      }
    } else if (type === 0x08 && id === 0x02) {
      const castLib = this.pop()
      return castLib.type === 'Number' && castLib.value === 0
        ? {
            type: 'The',
            name: 'number',
            of: { type: 'Identifier', name: 'castMembers' }
          }
        : this.getThe('numberOfMembers', 'castLib', [castLib])
    } else if (type >= 0x09 && type <= 0x15) {
      const kind =
        type === 0x0b || type === 0x0c
          ? 'field'
          : type === 0x14 || type === 0x15
            ? 'script'
            : 'member'
      const member = this.getMember(kind)
      const isChunk = type === 0x0a || type === 0x0c || type === 0x15
      return {
        type: 'The',
        name: memberProperties[id],
        of: isChunk ? this.getChunk(member) : member
      }
    } else {
      throw new Error(`Unsupported Lingo property: '${type}', '${id}'.`)
    }
  }

  getThe(name, callee, args) {
    return { type: 'The', name, of: { type: 'CallExpression', callee, args } }
  }

  // Members come with their cast library, 0 for any:
  getMember(callee) {
    const castLib = this.pop()
    const id = this.pop()
    const isAnyCast = castLib.type === 'Number' && castLib.value === 0
    return {
      type: 'CallExpression',
      callee,
      args: isAnyCast ? [id] : [id, castLib]
    }
  }

  // Variables that `put` and chunk expressions write to, by their kind.
  // `put` numbers params and locals in single steps, `delete` in the steps
  // of getParam:
  getReference(kind, step = 1) {
    if (kind >= 1 && kind <= 3) {
      return this.pop()
    } else if (kind === 4 || kind === 5) {
      const { value } = this.pop()
      const { params, locals } = this.handler
      const name = (kind === 4 ? params : locals)[value / step]
      return name.toLowerCase() === 'me'
        ? { type: 'Me' }
        : { type: 'Identifier', name }
    } else if (kind === 6) {
      return this.getMember('field')
    } else {
      throw new Error(`Unsupported Lingo variable kind: '${kind}'.`)
    }
  }

  // Chunks pop the first and last of lines, items, words and chars, with 0
  // for those not asked for, and the last 0 for single ones:
  getChunk(object) {
    const ranges = []
    for (const kind of chunkKinds.toReversed()) {
      const last = this.pop()
      const first = this.pop()
      ranges.push([kind, first, last])
    }
    // `the last word of s` gives its first char as -30001, counting down from
    // -30000 for the last char:
    const [, first] = ranges.at(-1)
    const lastKind = chunkKinds[-30000 - first.value]
    if (first.type === 'Number' && lastKind) {
      return getLastChunk(object, lastKind)
    }
    const isZero = node => node.type === 'Number' && node.value === 0
    let chunk = object
    for (const [kind, first, last] of ranges) {
      if (!isZero(first)) {
        chunk = {
          type: 'Chunk',
          object: chunk,
          kind,
          index: first,
          end: isZero(last) ? null : last
        }
      }
    }
    return chunk
  }

  decompileLoop(index, body) {
    const {
      type,
      variable,
      down,
      bodyStart = index + 1,
      bodyEnd,
      endIndex
    } = this.loopsByIndex.get(index)
    const loop = this.loopsByIndex.get(index)
    const statement =
      type === 'RepeatWhile'
        ? { type, condition: this.pop() }
        : type === 'RepeatIn'
          ? { type, variable, list: this.pop() }
          : (() => {
              const to = this.pop()
              const from = this.pop()
              return { type, variable, from, to, down }
            })()
    statement.body = this.decompileBlock(bodyStart, bodyEnd, loop)
    body.push(statement)
    return endIndex
  }

  // An if jumps past its then branch, which ends in a jump past the else
  // branch if there is one:
  decompileIf(index, end, loop, body) {
    const condition = this.pop()
    // An if that ends a case branch with an empty else jumps past the branch's
    // exit, which is its jump past the else too:
    const thenEnd = Math.min(this.getJumpIndex(this.instructions[index]), end)
    const last = this.instructions[thenEnd - 1]
    // `if c then next repeat` compiles as an if with an empty then and an
    // else that runs to the end of the loop, which no one writes:
    const isJump = last.name === 'jmp'
    const isNextRepeat = (
      isJump &&
      thenEnd - 1 === index + 1 &&
      this.getJumpIndex(last) === loop?.nextIndex
    )
    const elseEnd =
      isJump && thenEnd - 1 > index && !isNextRepeat
        ? this.getJumpIndex(last)
        : null
    if (elseEnd !== null && elseEnd >= thenEnd && elseEnd <= end) {
      body.push({
        type: 'If',
        condition,
        then: this.decompileBlock(index + 1, thenEnd - 1, loop),
        else: this.decompileBlock(thenEnd, elseEnd, loop)
      })
      return elseEnd
    } else {
      body.push({
        type: 'If',
        condition,
        then: this.decompileBlock(index + 1, thenEnd, loop),
        else: null
      })
      return thenEnd
    }
  }

  // A case keeps its subject on the stack, and each label peeks at it to
  // compare. Labels that share a branch compare with <> and jump into it,
  // the last one with = and past it. Branches end in a jump to the `pop`
  // that drops the subject, before which an otherwise branch may come:
  decompileCase(index, loop, body) {
    const subject = this.pop()
    const statement = { type: 'Case', subject, branches: [], otherwise: null }
    let labels = []
    let endIndex = null
    let peekIndex = index
    while (peekIndex !== null) {
      const depth = this.stack.length
      this.stack.push({ type: 'Peek' })
      let i = peekIndex + 1
      while (
        !(
          this.stack.length === depth + 2 &&
          (this.matches(i, 'eq') || this.matches(i, 'ntEq'))
        )
      ) {
        i = this.decompileInstruction(i, this.instructions.length, loop, [])
      }
      labels.push(this.pop())
      this.pop()
      const jump = this.instructions[i + 1]
      const target = this.getJumpIndex(jump)
      if (this.matches(i, 'ntEq')) {
        peekIndex = i + 2
      } else {
        const last = this.instructions[target - 1]
        const hasJump = last.name === 'jmp' && target - 1 > i + 1
        if (hasJump) {
          endIndex = this.getJumpIndex(last)
        }
        statement.branches.push({
          labels,
          body: this.decompileBlock(i + 2, hasJump ? target - 1 : target, loop)
        })
        labels = []
        if (this.matches(target, 'peek', 0)) {
          peekIndex = target
        } else {
          if (endIndex === null || target === endIndex) {
            endIndex = target
          } else {
            statement.otherwise = this.decompileBlock(target, endIndex, loop)
          }
          peekIndex = null
        }
      }
    }
    if (!this.matches(endIndex, 'pop', 1)) {
      throw new Error(`Unable to decompile case at '${index}'.`)
    }
    body.push(statement)
    return endIndex + 1
  }
}

function printScript({ properties, globals, handlers }) {
  const lines = []
  if (properties.length) {
    lines.push(`property ${properties.join(', ')}`)
  }
  if (globals.length) {
    lines.push(`global ${globals.join(', ')}`)
  }
  for (const { name, params, globals, body } of handlers) {
    if (lines.length) {
      lines.push('')
    }
    lines.push(params.length ? `on ${name} ${params.join(', ')}` : `on ${name}`)
    if (globals.length) {
      lines.push(`  global ${globals.join(', ')}`)
    }
    printStatements(body, '  ', lines)
    lines.push('end')
  }
  return lines.join('\n') + '\n'
}

function printStatements(statements, indent, lines) {
  for (const statement of statements) {
    printStatement(statement, indent, lines)
  }
}

function printStatement(statement, indent, lines) {
  const inner = indent + '  '
  const line = text => lines.push(indent + text)
  switch (statement.type) {
    case 'Assign':
      return line(`${print(statement.target)} = ${print(statement.value)}`)
    case 'Call': {
      // `put a, b` shows several values, `hilite` its chunk as a command,
      // and `go` the movie it goes to:
      const { expression } = statement
      const callee = expression.callee?.toLowerCase()
      const { args } = expression
      return line(
        callee === 'put' || callee === 'hilite'
          ? `${callee} ${args.map(arg => print(arg)).join(', ')}`
          : callee === 'go' && args.length === 2
            ? `go to frame ${print(args[0])} of movie ${print(args[1])}`
            : print(expression)
      )
    }
    case 'Put': {
      const { value, position, target } = statement
      return line(
        position
          ? `put ${print(value)} ${position} ${print(target)}`
          : `put ${print(value)}`
      )
    }
    case 'Delete':
      return line(`delete ${print(statement.target)}`)
    case 'Return':
      return line(
        statement.value ? `return ${print(statement.value)}` : 'return'
      )
    case 'Exit':
      return line('exit')
    case 'ExitRepeat':
      return line('exit repeat')
    case 'NextRepeat':
      return line('next repeat')
    case 'Tell': {
      const tellLines = []
      printStatements(statement.body, '', tellLines)
      if (tellLines.length === 1) {
        return line(`tell ${print(statement.target)} to ${tellLines[0]}`)
      } else {
        line(`tell ${print(statement.target)}`)
        printStatements(statement.body, inner, lines)
        return line('end tell')
      }
    }
    case 'If':
      line(`if ${print(statement.condition)} then`)
      printStatements(statement.then, inner, lines)
      if (statement.else) {
        line('else')
        printStatements(statement.else, inner, lines)
      }
      return line('end if')
    case 'Case':
      line(`case ${print(statement.subject)} of`)
      for (const { labels, body } of statement.branches) {
        lines.push(`${inner}${labels.map(label => print(label)).join(', ')}:`)
        printStatements(body, inner + '  ', lines)
      }
      if (statement.otherwise) {
        lines.push(`${inner}otherwise:`)
        printStatements(statement.otherwise, inner + '  ', lines)
      }
      return line('end case')
    case 'RepeatWhile':
      line(`repeat while ${print(statement.condition)}`)
      printStatements(statement.body, inner, lines)
      return line('end repeat')
    case 'RepeatIn':
      line(`repeat with ${statement.variable} in ${print(statement.list)}`)
      printStatements(statement.body, inner, lines)
      return line('end repeat')
    case 'RepeatWith': {
      const { variable, from, to, down } = statement
      line(
        `repeat with ${variable} = ${print(from)} ${down ? 'down to' : 'to'} ${
          print(to)
        }`
      )
      printStatements(statement.body, inner, lines)
      return line('end repeat')
    }
    default:
      throw new Error(`Unable to print Lingo statement: '${statement.type}'.`)
  }
}

// Binary operators by precedence, lowest first, as parseScript() reads them:
const precedences = Object.fromEntries(
  [
    ['and', 'or'],
    ['=', '<>', '<', '>', '<=', '>=', 'contains', 'starts'],
    ['&', '&&'],
    ['+', '-'],
    ['*', '/', 'mod']
  ].flatMap((operators, level) =>
    operators.map(operator => [operator, level + 1])
  )
)
const unaryPrecedence = 6
const postfixPrecedence = 7

function getPrecedence(node) {
  return node.type === 'Binary'
    ? precedences[node.operator]
    : node.type === 'Unary'
      ? unaryPrecedence
      : postfixPrecedence
}

function print(node, precedence = 0) {
  const text = printNode(node)
  return getPrecedence(node) < precedence ? `(${text})` : text
}

// What dots and brackets follow, and what `the x of` takes, binds tightest:
function printObject(node) {
  return node.type === 'The' && node.of
    ? `(${printNode(node)})`
    : print(node, postfixPrecedence)
}

function printNode(node) {
  switch (node.type) {
    case 'Number':
      return printNumber(node)
    case 'String':
      return printString(node.value)
    case 'Symbol':
      return `#${node.name}`
    case 'Identifier':
      return node.name
    case 'Me':
      return 'me'
    case 'Binary': {
      const precedence = precedences[node.operator]
      return `${print(node.left, precedence)} ${node.operator} ${
        print(
          node.right,
          precedence + 1
        )
      }`
    }
    case 'Unary':
      return node.operator === 'not'
        ? `not ${print(node.operand, unaryPrecedence)}`
        : `-${print(node.operand, unaryPrecedence)}`
    case 'CallExpression':
      return (
        !node.args.length &&
        constantCalls.includes(node.callee.toLowerCase())
      )
        ? node.callee
        : `${node.callee}(${printList(node.args)})`
    case 'MethodCall':
      return `${printObject(node.object)}.${node.name}(${printList(node.args)})`
    case 'Property':
      return node.isThe
        ? `the number of ${node.object.name}s of ${
            printObject(node.object.object)
          }`
        : `${printObject(node.object)}.${node.name}`
    case 'Index':
      return `${printObject(node.object)}[${printRange(node)}]`
    case 'Chunk':
      return node.isThe
        ? `the last ${node.kind} of ${printObject(node.object)}`
        : node.isDotSyntax
          ? `${printObject(node.object)}.${node.kind}[${printRange(node)}]`
          : `${node.kind} ${print(node.index)}${
              node.end ? ` to ${print(node.end)}` : ''
            } of ${printObject(node.object)}`
    case 'List':
      return `[${printList(node.items)}]`
    case 'PropList':
      return node.entries.length
        ? `[${
            node.entries
              .map(([key, value]) => `${print(key)}: ${print(value)}`)
              .join(', ')
          }]`
        : '[:]'
    case 'The':
      return node.name === 'numberOfMembers'
        ? `the number of members of ${printObject(node.of)}`
        : node.of
          ? `the ${node.name} of ${printObject(node.of)}`
          : `the ${node.name}`
    default:
      throw new Error(`Unable to print Lingo expression: '${node.type}'.`)
  }
}

function printList(nodes) {
  return nodes.map(node => print(node)).join(', ')
}

function printRange({ index, end }) {
  return end ? `${print(index)}..${print(end)}` : print(index)
}

// Numbers have no exponents, and floats a decimal point:
function printNumber({ value, isFloat }) {
  const text = Math.abs(value).toString().includes('e')
    ? Math.abs(value)
        .toFixed(20)
        .replace(/\.?0+$/, '')
    : Math.abs(value).toString()
  const number = isFloat && !text.includes('.') ? `${text}.0` : text
  return value < 0 || Object.is(value, -0) ? `-${number}` : number
}

// Strings can't hold quotes, line breaks or enter, which join them as
// constants:
function printString(value) {
  const constants = {
    '"': 'QUOTE',
    '\r': 'RETURN',
    '\n': 'RETURN',
    '\x03': 'ENTER'
  }
  const separator = new RegExp(`([${Object.keys(constants).join('')}])`)
  const parts = value.split(separator).filter(Boolean)
  return parts.length
    ? parts
        .map(part => constants[part] ?? `"${part}"`)
        .join(' & ')
    : '""'
}
