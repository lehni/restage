import { parseScript } from './parse.js'
import {
  animationProperties,
  chunkKinds,
  memberProperties,
  movieProperties,
  putPositions,
  spriteProperties
} from './decompile.js'

// Compile Lingo to the bytecode Director runs, as Director compiles it. The
// handlers become what readScript() reads, so writeScript() can write them.
// Names come from the cast's shared name list, which takes new ones at its
// end:
export function assembleScript(source, { names, compilerVersion }) {
  const script = parseScript(source)
  const lineStarts = [0]
  for (const match of source.matchAll(/\r\n|\r|\n/g)) {
    lineStarts.push(match.index + match[0].length)
  }
  const literals = []
  const handlerNames = script.handlers.map(({ name }) => name.toLowerCase())
  // Until Director 8.5, variables and literals are numbered in steps of 8:
  const step = compilerVersion >= 8.5 ? 1 : 8
  const context = {
    script,
    source,
    lineStarts,
    names,
    compilerVersion,
    step,
    literals,
    handlerNames
  }
  const getSpelling = name => names[getNameIndex(names, name)]
  return {
    properties: script.properties.map(getSpelling),
    globals: script.globals.map(getSpelling),
    handlers: script.handlers.map(handler =>
      new HandlerAssembler(handler, context).assemble()
    ),
    literals,
    names,
    compilerVersion,
    step
  }
}

// Lingo ignores case, and names keep the spelling they were first given:
export function getNameIndex(names, name) {
  const word = name.toLowerCase()
  const index = names.findIndex(other => other.toLowerCase() === word)
  return index >= 0 ? index : names.push(name) - 1
}

class HandlerAssembler {
  constructor(handler, context) {
    this.handler = handler
    this.context = context
    this.instructions = []
    this.line = handler.line
    this.locals = []
    const { script } = context
    const lowerCase = list => list.map(name => name.toLowerCase())
    this.params = lowerCase(handler.params)
    this.globals = lowerCase([...script.globals, ...handler.globals])
    this.properties = lowerCase(script.properties)
  }

  assemble() {
    const { name, params, globals, body, line, endLine } = this.handler
    const { source, lineStarts } = this.context
    this.assembleBlock(body)
    this.resolveJumps()
    // The line table holds the length of each line's bytecode, from the
    // line after `on` to the one before `end`:
    const lengths = new Array(endLine - line - 1).fill(0)
    for (const instruction of this.instructions) {
      lengths[instruction.line - line - 1] += 1 + instruction.size
    }
    // Lengths from 128 take two bytes, the first with its top bit set:
    const lineTable = Uint8Array.from(
      lengths.flatMap(length =>
        length < 0x80 ? [length] : [0x80 | (length >> 8), length & 0xff]
      )
    )
    this.emit('ret')
    // The record points behind the handler's name in its `on` line:
    const lineStart = lineStarts[line - 1]
    const prefix = /^\s*on\s+/i.exec(source.slice(lineStart))[0]
    const getSpelling = name => this.getSpelling(name)
    return {
      name: getSpelling(name),
      vectorPosition: eventVectorPositions[name.toLowerCase()] ?? -1,
      sourceOffset: lineStart + prefix.length + name.length,
      sourceLine: line,
      lineTable,
      stackHeight:
        this.context.step === 1
          ? getStackHeight(this.instructions, this.context.compilerVersion)
          : null,
      params: params.map(getSpelling),
      locals: this.locals,
      globals: globals.map(getSpelling),
      instructions: this.instructions.map(
        ({ line, isExit, ...instruction }) => instruction
      )
    }
  }

  // Arguments take one byte below 32, as numbers in steps of 8 did, and from
  // 8.5.1 below 256:
  emit(name, argument = null, size = null) {
    this.instructions.push({
      name,
      argument,
      size: size ?? (argument === null ? 0 : this.getSize(argument)),
      line: this.line
    })
  }

  // The stack height still counts the subjects that exits drop, as the code
  // after them runs with them:
  emitExitPop() {
    this.emit('pop', this.stackDepth)
    this.instructions.at(-1).isExit = true
  }

  getSize(number) {
    return number < (this.context.compilerVersion >= 8.51 ? 256 : 32) ? 1 : 2
  }

  // Director 7 pushes integers in two bytes with pushInt8's opcode, 8.5.0
  // with pushInt16's, both keeping larger ones as literals, and 8.5.1 in as
  // few bytes as they need:
  emitInteger(value) {
    const { compilerVersion } = this.context
    if (value === 0) {
      this.emit('pushZero')
    } else if (
      compilerVersion < 8.51 &&
      (value < -0x8000 || value >= 0x8000)
    ) {
      this.emitLiteral('integer', value)
    } else if (compilerVersion < 8.5) {
      this.emit('pushInt8', value, 2)
    } else if (compilerVersion < 8.51) {
      this.emit('pushInt16', value, 2)
    } else if (value >= -0x80 && value < 0x80) {
      this.emit('pushInt8', value, 1)
    } else if (value >= -0x8000 && value < 0x8000) {
      this.emit('pushInt16', value, 2)
    } else {
      this.emit('pushInt32', value, 4)
    }
  }

  // Jumps go to labels, which mark the index of the instruction they lead to:
  createLabel() {
    return { index: null }
  }

  placeLabel(label) {
    label.index = this.instructions.length
  }

  // Forward jumps take two bytes, as the compiler doesn't know how far they
  // go when it writes them. endRepeat jumps back by as many bytes:
  emitJump(name, label) {
    this.instructions.push({
      name,
      argument: null,
      size: 2,
      label,
      line: this.line
    })
  }

  // Jumps that end a block belong to the line before the one that ends it,
  // or to where its statement starts, when that line continues another:
  getLineBefore(line) {
    const { source, lineStarts } = this.context
    const isContinued = line =>
      /[¬\\][ \t]*(\r\n|\r|\n)$/.test(
        source.slice(lineStarts[line - 1], lineStarts[line])
      )
    let before = line - 1
    while (isContinued(before - 1)) {
      before--
    }
    return before
  }

  getOffset() {
    return this.instructions.reduce(
      (offset, { size }) => offset + 1 + size,
      0
    )
  }

  // endRepeat jumps back to the start of its loop:
  emitEndRepeat(label) {
    const offsets = this.instructions
      .slice(0, label.index)
      .reduce((offset, { size }) => offset + 1 + size, 0)
    const distance = this.getOffset() - offsets
    this.emit('endRepeat', distance)
  }

  resolveJumps() {
    const offsets = []
    let offset = 0
    for (const instruction of this.instructions) {
      offsets.push(offset)
      offset += 1 + instruction.size
    }
    offsets.push(offset)
    this.instructions.forEach((instruction, index) => {
      const { label } = instruction
      if (label) {
        const distance = offsets[label.index] - offsets[index]
        instruction.argument = distance
        delete instruction.label
      }
    })
  }

  getName(name) {
    return getNameIndex(this.context.names, name)
  }

  // Names keep the spelling they first had in the cast:
  getSpelling(name) {
    return this.context.names[this.getName(name)]
  }

  // Each use of a literal adds one, while 8.5.1 shares them:
  emitLiteral(type, value) {
    const { literals, compilerVersion } = this.context
    const index =
      compilerVersion >= 8.51
        ? literals.findIndex(
            literal => literal.type === type && literal.value === value
          )
        : -1
    this.emitNumbered(
      'pushCons',
      index >= 0 ? index : literals.push({ type, value }) - 1
    )
  }

  // 8.5.1 pushes floats in place that 32 bits hold exactly:
  emitFloat(value) {
    if (this.context.compilerVersion >= 8.51 && Math.fround(value) === value) {
      const view = new DataView(new ArrayBuffer(4))
      view.setFloat32(0, value)
      this.emit('pushFloat32', view.getInt32(0), 4)
    } else {
      this.emitLiteral('float', value)
    }
  }

  // Variables and literals are numbered in steps of 8 before Director 8.5,
  // and take one byte for the first 32:
  emitNumbered(name, number) {
    this.emit(name, number * this.context.step, this.getSize(number))
  }

  // Variables are the handler's params, the globals it or its script
  // declares, its script's properties, or else its locals:
  emitVariable(prefix, name) {
    const [kind, number] = this.getVariable(name)
    if (kind === 'Param' || kind === 'Local') {
      this.emitNumbered(prefix + kind, number)
    } else {
      this.emit(prefix + kind, number)
    }
  }

  getVariable(name) {
    const word = name.toLowerCase()
    const paramIndex = this.params.indexOf(word)
    if (paramIndex >= 0) {
      return ['Param', paramIndex]
    } else if (this.globals.includes(word)) {
      return ['Global', this.getName(name)]
    } else if (this.properties.includes(word)) {
      return ['Prop', this.getName(name)]
    } else if (
      topLevelProperties.includes(word) &&
      this.context.compilerVersion >= 8.51
    ) {
      return ['TopLevelProp', this.getName(name)]
    } else {
      let localIndex = this.locals.findIndex(
        local => local.toLowerCase() === word
      )
      if (localIndex < 0) {
        localIndex = this.locals.push(this.getSpelling(name)) - 1
      }
      return ['Local', localIndex]
    }
  }

  assembleBlock(statements) {
    for (const statement of statements) {
      this.assembleStatement(statement)
    }
  }

  assembleStatement(statement) {
    this.line = statement.line
    switch (statement.type) {
      case 'Global':
      case 'Comment':
        break
      case 'Assign':
        this.assembleAssign(statement)
        break
      case 'Call':
        this.assembleCall(statement.expression, true)
        break
      case 'Return':
        // Returns from inside a case drop its subject first, as exits do:
        if (this.stackDepth) {
          this.emitExitPop()
        }
        if (statement.value) {
          this.assembleExpression(statement.value)
        }
        this.emit('pushArgListNoRet', statement.value ? 1 : 0)
        this.emit('extCall', this.getName('return'))
        break
      case 'Exit':
        // Exits from inside a case drop its subject first:
        if (this.stackDepth) {
          this.emitExitPop()
        }
        this.emit('ret')
        break
      case 'If':
        this.assembleIf(statement)
        break
      case 'RepeatWhile':
      case 'RepeatWith':
      case 'RepeatIn':
        this.assembleRepeat(statement)
        break
      case 'ExitRepeat':
        this.emitJump('jmp', this.loop.exit)
        break
      case 'NextRepeat':
        this.emitJump('jmp', this.loop.next)
        break
      case 'Go': {
        // A movie without a frame starts at its first:
        const { target, movie } = statement
        const args = [
          target ?? { type: 'Number', value: 1, isFloat: false },
          ...(movie ? [movie] : [])
        ]
        this.assembleCall({ type: 'CallExpression', callee: 'go', args }, true)
        break
      }
      case 'Put':
        this.assemblePut(statement)
        break
      case 'Delete':
        this.assembleDelete(statement)
        break
      case 'Case':
        this.assembleCase(statement)
        break
      case 'Tell': {
        this.assembleExpression(statement.target)
        this.emit('startTell')
        const { isInTell } = this
        this.isInTell = true
        this.assembleBlock(statement.body)
        this.isInTell = isInTell
        // The end of a block belongs to `end tell`:
        this.line = statement.endLine ?? this.line
        this.emit('endTell')
        break
      }
      case 'Command':
        this.assembleCall(
          {
            type: 'CallExpression',
            callee: statement.name,
            args: statement.args
          },
          true
        )
        break
      default:
        throw new Error(`Unsupported Lingo construct: '${statement.type}'.`)
    }
  }

  assembleIf({ condition, then, else: otherwise, elseLine }) {
    const elseLabel = this.createLabel()
    this.assembleExpression(condition)
    this.emitJump('jmpIfZ', elseLabel)
    this.assembleBlock(then)
    // Director jumps over an else even when it's empty:
    if (otherwise) {
      const endLabel = this.createLabel()
      this.line = this.getLineBefore(elseLine)
      this.emitJump('jmp', endLabel)
      this.placeLabel(elseLabel)
      this.assembleBlock(otherwise)
      this.placeLabel(endLabel)
    } else {
      this.placeLabel(elseLabel)
    }
  }

  // Loops test at their start and jump out with jmpIfZ, and end in an
  // endRepeat back to their start. `repeat with` counts its variable up or
  // down, and `repeat with x in list` keeps the list, its count and the
  // index on the stack:
  assembleRepeat(statement) {
    const { type, variable } = statement
    const outer = this.loop
    const start = this.createLabel()
    const loop = { next: this.createLabel(), exit: this.createLabel() }
    this.loop = loop
    if (type === 'RepeatWhile') {
      this.placeLabel(start)
      this.assembleExpression(statement.condition)
      this.emitJump('jmpIfZ', loop.exit)
      this.assembleBlock(statement.body)
      // What follows the body belongs to `end repeat`:
      this.line = statement.endLine
      this.placeLabel(loop.next)
      this.emitEndRepeat(start)
      this.placeLabel(loop.exit)
    } else if (type === 'RepeatWith') {
      this.assembleExpression(statement.from)
      this.emitVariable('set', variable)
      this.placeLabel(start)
      this.emitVariable('get', variable)
      this.assembleExpression(statement.to)
      this.emit(statement.down ? 'gtEq' : 'ltEq')
      this.emitJump('jmpIfZ', loop.exit)
      this.assembleBlock(statement.body)
      // What follows the body belongs to `end repeat`:
      this.line = statement.endLine
      this.placeLabel(loop.next)
      this.emitInteger(statement.down ? -1 : 1)
      this.emitVariable('get', variable)
      this.emit('add')
      this.emitVariable('set', variable)
      this.emitEndRepeat(start)
      this.placeLabel(loop.exit)
    } else {
      this.assembleExpression(statement.list)
      this.emit('peek', 0)
      this.emit('pushArgList', 1)
      this.emit('extCall', this.getName('count'))
      this.emit('pushInt8', 1, 1)
      this.placeLabel(start)
      this.emit('peek', 0)
      this.emit('peek', 2)
      this.emit('ltEq')
      this.emitJump('jmpIfZ', loop.exit)
      this.emit('peek', 2)
      this.emit('peek', 1)
      this.emit('pushArgList', 2)
      this.emit('extCall', this.getName('getAt'))
      this.emitVariable('set', variable)
      this.assembleBlock(statement.body)
      // What follows the body belongs to `end repeat`:
      this.line = statement.endLine
      this.placeLabel(loop.next)
      this.emit('pushInt8', 1, 1)
      this.emit('add')
      this.emitEndRepeat(start)
      this.placeLabel(loop.exit)
      this.emit('pop', 3)
    }
    this.loop = outer
  }

  // A case keeps its subject on the stack, and each label peeks at it to
  // compare. Labels that share a branch compare with <> and jump into it, the
  // last one with = and past it. Branches end in a jump to the `pop` that
  // drops the subject, before which an otherwise branch may come:
  assembleCase({ subject, branches, otherwise, otherwiseLine, endLine }) {
    const end = this.createLabel()
    this.assembleExpression(subject)
    this.stackDepth = (this.stackDepth ?? 0) + 1
    branches.forEach(({ labels, body, line }, index) => {
      const bodyLabel = this.createLabel()
      const next = this.createLabel()
      this.line = line
      labels.forEach((label, labelIndex) => {
        const isLast = labelIndex === labels.length - 1
        this.emit('peek', 0)
        this.assembleExpression(label)
        this.emit(isLast ? 'eq' : 'ntEq')
        this.emitJump('jmpIfZ', isLast ? next : bodyLabel)
      })
      this.placeLabel(bodyLabel)
      this.assembleBlock(body)
      if (otherwise || index < branches.length - 1) {
        this.line = this.getLineBefore(
          branches[index + 1]?.line ?? otherwiseLine
        )
        this.emitJump('jmp', end)
      }
      this.placeLabel(next)
    })
    if (otherwise) {
      this.assembleBlock(otherwise)
    }
    this.placeLabel(end)
    this.stackDepth--
    this.line = endLine
    this.emit('pop', 1)
  }

  // `put x after s` and `put x into char 1 of s` write to variables and
  // fields, numbering params and locals in single steps:
  assemblePut({ value, position, target }) {
    if (!position) {
      this.assembleCall(
        { type: 'CallExpression', callee: 'put', args: [value] },
        true
      )
    } else if (position === 'into' && target.type === 'Identifier') {
      this.assembleAssign({ target, value })
    } else if (isPropertyIndex(target)) {
      // `put x after s.word[2]` sets the contents of the chunk by reference,
      // swapped in front of the value:
      this.assembleExpression(value)
      this.emit('pushArgList', this.assembleIndexArgs(target, true))
      this.emit('objCall', this.getName('getPropRef'))
      this.emit('swap')
      this.emit('pushArgListNoRet', 2)
      this.emit('objCall', this.getName(putMethods[position]))
    } else {
      this.assembleExpression(value)
      const isChunk = target.type === 'Chunk' && !target.isDotSyntax
      const object = isChunk ? this.assembleChunkRanges(target) : target
      const kind = this.assembleReference(object, 1)
      this.emit(
        isChunk ? 'putChunk' : 'put',
        (putPositions.indexOf(position) << 4) | kind
      )
    }
  }

  // `delete word 2 of s` numbers params and locals as getParam does, and
  // `delete s.word[2]` takes the chunk by reference:
  assembleDelete({ target }) {
    if (target.isDotSyntax) {
      this.emit('pushArgList', this.assembleIndexArgs(target, true))
      this.emit('objCall', this.getName('getPropRef'))
      this.emit('pushArgListNoRet', 1)
      this.emit('objCall', this.getName('delete'))
    } else {
      const object = this.assembleChunkRanges(target)
      this.emit(
        'deleteChunk',
        this.assembleReference(object, this.context.step)
      )
    }
  }

  // Variables and fields that put and chunk commands write to, by their kind:
  assembleReference(object, step) {
    if (object.type === 'Identifier' || object.type === 'Me') {
      const [kind, number] = this.getVariable(
        object.type === 'Me' ? 'me' : object.name
      )
      if (kind === 'Param' || kind === 'Local') {
        this.emitInteger(number * step)
      } else {
        this.emit('pushVarRef', number)
      }
      return referenceKinds[kind]
    } else if (
      object.type === 'CallExpression' &&
      object.callee.toLowerCase() === 'field'
    ) {
      this.assembleMember(object)
      return 6
    } else {
      throw new Error(
        `Unsupported Lingo construct: 'Reference ${object.type}'.`
      )
    }
  }

  // Members push their name or number and their cast library, 0 for any:
  assembleMember({ args: [id, castLib] }) {
    this.assembleExpression(id)
    if (castLib) {
      this.assembleExpression(castLib)
    } else {
      this.emitInteger(0)
    }
  }

  assembleAssign({ target, value }) {
    if (target.type === 'Identifier' || target.type === 'Me') {
      this.assembleExpression(value)
      this.emitVariable('set', target.type === 'Me' ? 'me' : target.name)
    } else if (target.type === 'The') {
      this.assembleThe(target, 'set', value)
    } else if (target.type === 'Index' || target.type === 'Chunk') {
      // `list[i] = x` sets an item, `object.prop[i] = x` and
      // `s.char[i] = x` one of the property:
      // setProp returns, even as a statement, until MX 2004:
      const args = this.assembleIndexArgs(target)
      const isSetProp = args > 2 || target.type === 'Chunk'
      const hasResult = isSetProp && this.context.compilerVersion < 8.51
      this.assembleExpression(value)
      this.emit(hasResult ? 'pushArgList' : 'pushArgListNoRet', args + 1)
      this.emit('objCall', this.getName(isSetProp ? 'setProp' : 'setAt'))
    } else if (target.type === 'Property') {
      this.assembleObject(target.object)
      this.assembleExpression(value)
      this.emit('setObjProp', this.getName(target.name))
    } else {
      throw new Error(`Unsupported Lingo construct: 'Assign ${target.type}'.`)
    }
  }

  assembleCall(expression, isStatement) {
    if (
      isStatement &&
      expression.type === 'CallExpression' &&
      expression.callee.toLowerCase() === 'hilite' &&
      expression.args[0]?.type === 'Chunk'
    ) {
      // `hilite char 1 to 3 of field "x"`:
      this.assembleMember(this.assembleChunkRanges(expression.args[0]))
      this.emit('hiliteChunk')
      return
    }
    const pushArgs = count =>
      this.emit(isStatement ? 'pushArgListNoRet' : 'pushArgList', count)
    if (expression.type === 'CallExpression') {
      const { callee, args } = expression
      for (const arg of args) {
        this.assembleExpression(arg)
      }
      pushArgs(args.length)
      // `new` calls the built-in one, which calls the script's own:
      const handlerIndex =
        callee.toLowerCase() === 'new'
          ? -1
          : this.context.handlerNames.indexOf(callee.toLowerCase())
      // Tells call the script's own handlers too, and others in the target:
      if (handlerIndex >= 0) {
        this.emit('localCall', handlerIndex)
      } else if (this.isInTell) {
        this.emit('tellCall', this.getName(callee))
      } else {
        this.emit('extCall', this.getName(callee))
      }
    } else if (expression.type === 'MethodCall') {
      const { object, name, args } = expression
      this.assembleObject(object)
      for (const arg of args) {
        this.assembleExpression(arg)
      }
      pushArgs(args.length + 1)
      this.emit('objCall', this.getName(name))
    } else {
      throw new Error(`Unsupported Lingo construct: '${expression.type}'.`)
    }
  }

  // Some constants are numbers and strings, the others calls:
  assembleConstant(name) {
    if (name === 'true' || name === 'false') {
      this.emitInteger(name === 'true' ? 1 : 0)
    } else if (name in constantStrings) {
      this.emitLiteral('string', constantStrings[name])
    } else {
      this.emit('pushArgList', 0)
      this.emit('extCall', this.getName(name))
    }
  }

  // `the` properties of the movie are built-in functions, numbered properties
  // or named ones. Those of sprites, sounds, cast libraries and members follow
  // what they belong to, by their number and the kind of their owner, which
  // comes before the value they are set to:
  assembleThe({ name, of }, prefix, value = null) {
    const word = name.toLowerCase()
    const getId = properties =>
      properties.findIndex(property => property?.toLowerCase() === word)
    const assembleValue = () => {
      if (value) {
        this.assembleExpression(value)
      }
    }
    const emitProperty = (type, id) => {
      assembleValue()
      this.emitInteger(id)
      this.emit(prefix, type)
    }
    if (!of) {
      if (prefix === 'get' && theBuiltins.includes(word)) {
        this.emit('pushArgList', 0)
        this.emit('theBuiltin', this.getName(name))
      } else if (getId(movieProperties) >= 0) {
        emitProperty(0x00, getId(movieProperties))
      } else if (getId(animationProperties) >= 0) {
        emitProperty(0x07, getId(animationProperties))
      } else {
        assembleValue()
        this.emit(`${prefix}MovieProp`, this.getName(name))
      }
    } else if (
      of.type === 'CallExpression' &&
      of.args.length === 1 && (
        of.callee.toLowerCase() === 'sprite' && getId(spriteProperties) >= 0 ||
        of.callee.toLowerCase() === 'sound' && word === 'volume'
      )
    ) {
      this.assembleExpression(of.args[0])
      emitProperty(
        of.callee.toLowerCase() === 'sprite' ? 0x06 : 0x04,
        of.callee.toLowerCase() === 'sprite' ? getId(spriteProperties) : 1
      )
    } else if (word === 'numberofmembers') {
      this.assembleExpression(of.args[0])
      emitProperty(0x08, 0x02)
    } else if (
      word === 'number' &&
      of.type === 'Identifier' &&
      of.name.toLowerCase() === 'castlibs'
    ) {
      emitProperty(0x08, 0x04)
    } else if (word === 'number' && of.type === 'Identifier') {
      // `the number of castMembers`, in any cast:
      this.emitInteger(0)
      emitProperty(0x08, 0x02)
    } else if (getId(memberProperties) >= 0 && isMemberReference(of)) {
      const isChunk = of.type === 'Chunk'
      const member = isChunk ? this.assembleChunkRanges(of) : of
      const kind = member.callee.toLowerCase()
      this.assembleMember(member)
      emitProperty(
        (kind === 'field' ? 0x0b : kind === 'script' ? 0x14 : 0x09) +
        (isChunk ? 1 : 0),
        getId(memberProperties)
      )
    } else {
      // The others are the object's own, as `castLib(c).number`:
      this.assembleExpression(of)
      assembleValue()
      this.emit(`${prefix}ObjProp`, this.getName(name))
    }
  }

  // Chunks push the first and last of chars, words, items and lines, with 0
  // for those not asked for, and the last 0 for single ones. Returns what the
  // chunks are of:
  assembleChunkRanges(chunk) {
    if (chunk.isThe) {
      // `the last word of s` gives its first char as -30001, counting down
      // from -30000 for the last char:
      this.emitInteger(-30000 - chunkKinds.indexOf(chunk.kind))
      for (let i = 0; i < 7; i++) {
        this.emitInteger(0)
      }
      return chunk.object
    }
    const ranges = new Map()
    let object = chunk
    while (object.type === 'Chunk') {
      ranges.set(object.kind, object)
      object = object.object
    }
    for (const kind of chunkKinds) {
      const range = ranges.get(kind)
      if (range) {
        this.assembleExpression(range.index)
        if (range.end) {
          this.assembleExpression(range.end)
        } else {
          this.emitInteger(0)
        }
      } else {
        this.emitInteger(0)
        this.emitInteger(0)
      }
    }
    return object
  }

  // Push what `list[i]`, `object.prop[i..j]` and `s.char[i]` call their
  // method with, and return how many:
  assembleIndexArgs(node, isReference = false) {
    const { object, index, end } = node
    const isProperty = node.type === 'Chunk' || object.type === 'Property'
    if (isProperty) {
      this.assembleOwner(
        node.type === 'Chunk' ? object : object.object,
        isReference
      )
      this.emit(
        'pushSymb',
        this.getName(node.type === 'Chunk' ? node.kind : object.name)
      )
    } else {
      this.assembleObject(object)
    }
    this.assembleExpression(index)
    if (end) {
      this.assembleExpression(end)
    }
    return (isProperty ? 3 : 2) + (end ? 1 : 0)
  }

  // What chunks and items belong to: chunks and items of other ones are
  // taken by reference, as are the variables of chunks that are changed:
  assembleOwner(owner, isReference) {
    if (isPropertyIndex(owner)) {
      this.emit('pushArgList', this.assembleIndexArgs(owner, isReference))
      this.emit('objCall', this.getName('getPropRef'))
    } else if (isReference && isVariable(owner)) {
      const [kind, number] = this.getVariable(getVariableName(owner))
      if (kind === 'Param' || kind === 'Local') {
        this.emitInteger(number)
      } else {
        this.emit('pushVarRef', number)
      }
      this.emit('pushChunkVarRef', referenceKinds[kind])
    } else {
      this.assembleObject(owner)
    }
  }

  assembleIndex(node) {
    const args = this.assembleIndexArgs(node)
    this.emit('pushArgList', args)
    this.emit('objCall', this.getName(args > 2 ? 'getProp' : 'getAt'))
  }

  // `char 1 to 3 of s` pushes its ranges, then what they are of:
  assembleChunk(node) {
    if (node.isThe) {
      // `the last word of s` follows the movie's numbered properties:
      this.assembleExpression(node.object)
      this.emitInteger(12 + chunkKinds.indexOf(node.kind))
      this.emit('get', 0x00)
    } else if (node.isDotSyntax) {
      this.assembleIndex(node)
    } else {
      const object = this.assembleChunkRanges(node)
      this.assembleExpression(object)
      this.emit('getChunk')
    }
  }

  // MX 2004 gets the properties that others are read from, set on or called
  // with getChainedProp:
  assembleObject(node) {
    if (isPropertyIndex(node)) {
      this.assembleOwner(node, false)
    } else if (
      node.type === 'Property' &&
      this.context.compilerVersion >= 8.51 &&
      !(node.name.toLowerCase() === 'count' && node.object.type === 'Property')
    ) {
      this.assembleObject(node.object)
      this.emit('getChainedProp', this.getName(node.name))
    } else {
      this.assembleExpression(node)
    }
  }

  assembleExpression(node) {
    switch (node.type) {
      case 'Number':
        if (node.isFloat) {
          this.emitFloat(node.value)
        } else {
          this.emitInteger(node.value)
        }
        break
      case 'String':
        this.emitLiteral('string', node.value)
        break
      case 'Symbol':
        this.emit('pushSymb', this.getName(node.name))
        break
      case 'Identifier':
      case 'Me':
        this.emitVariable('get', node.type === 'Me' ? 'me' : node.name)
        break
      case 'Binary':
        this.assembleExpression(node.left)
        this.assembleExpression(node.right)
        this.emit(binaryOpcodes[node.operator.toLowerCase()])
        break
      case 'Unary':
        // Unary plus compiles to nothing:
        this.assembleExpression(node.operand)
        if (node.operator !== '+') {
          this.emit(node.operator === '-' ? 'inv' : 'not')
        }
        break
      case 'List':
        for (const item of node.items) {
          this.assembleExpression(item)
        }
        this.emit('pushArgList', node.items.length)
        this.emit('pushList')
        break
      case 'PropList':
        for (const [key, value] of node.entries) {
          this.assembleExpression(key)
          this.assembleExpression(value)
        }
        this.emit('pushArgList', node.entries.length * 2)
        this.emit('pushPropList')
        break
      case 'Constant':
        this.assembleConstant(node.name.toLowerCase())
        break
      case 'Index':
        this.assembleIndex(node)
        break
      case 'The':
        this.assembleThe(node, 'get')
        break
      case 'Chunk':
        this.assembleChunk(node)
        break
      case 'Property':
        // `object.prop.count` counts with a method of the object:
        if (node.isThe) {
          // `the number of words of s`:
          this.assembleExpression(node.object.object)
          this.emitInteger(chunkKinds.indexOf(node.object.name) + 1)
          this.emit('get', 0x01)
        } else if (
          node.name.toLowerCase() === 'count' &&
          node.object.type === 'Property'
        ) {
          this.assembleOwner(node.object.object, false)
          this.emit('pushSymb', this.getName(node.object.name))
          this.emit('pushArgList', 2)
          this.emit('objCall', this.getName('count'))
        } else {
          this.assembleObject(node.object)
          this.emit('getObjProp', this.getName(node.name))
        }
        break
      case 'CallExpression':
        if (node.callee.toLowerCase() === 'field') {
          this.assembleMember(node)
          this.emit('getField')
        } else {
          this.assembleCall(node, false)
        }
        break
      case 'MethodCall':
        this.assembleCall(node, false)
        break
      default:
        throw new Error(`Unsupported Lingo construct: '${node.type}'.`)
    }
  }
}

const binaryOpcodes = {
  '*': 'mul',
  '+': 'add',
  '-': 'sub',
  '/': 'div',
  'mod': 'mod',
  '&': 'joinStr',
  '&&': 'joinPadStr',
  '<': 'lt',
  '<=': 'ltEq',
  '<>': 'ntEq',
  '=': 'eq',
  '>': 'gt',
  '>=': 'gtEq',
  'and': 'and',
  'or': 'or',
  'contains': 'containsStr',
  'starts': 'contains0Str'
}

const constantStrings = {
  empty: '',
  return: '\r',
  enter: '\x03',
  tab: '\t',
  quote: '"'
}

// The objects that MX 2004 offers everywhere:
const topLevelProperties = [
  '_global', '_key', '_mouse', '_movie', '_player', '_sound', '_system'
]

// The `the` properties that are built-in functions:
const theBuiltins = [
  'clickloc', 'clickon', 'commanddown', 'controldown', 'doubleclick', 'frame',
  'key', 'keycode', 'labellist', 'lastkey', 'machinetype', 'maxinteger',
  'mousedown', 'mouseh', 'mousemember', 'mouseup', 'mousev', 'optiondown',
  'shiftdown', 'stagebottom', 'stageleft', 'stageright', 'stagetop',
  'stilldown', 'systemdate', 'ticks', 'time'
]

function isPropertyIndex(node) {
  return (
    node.type === 'Chunk' && node.isDotSyntax ||
    node.type === 'Index' && node.object.type === 'Property'
  )
}

function isVariable(node) {
  return node.type === 'Identifier' || node.type === 'Me'
}

function getVariableName(node) {
  return node.type === 'Me' ? 'me' : node.name
}

const putMethods = {
  into: 'setContents',
  after: 'setContentsAfter',
  before: 'setContentsBefore'
}

const referenceKinds = { Global: 1, Prop: 3, Param: 4, Local: 5 }

// Event handlers take fixed places in the script's handler vector, as Director
// 8.5 compiles them:
const eventVectorPositions = {
  mousedown: 0,
  mouseup: 1,
  keydown: 2,
  keyup: 3,
  timeout: 4,
  prepareframe: 5,
  mousestilldown: 6,
  mouseenter: 7,
  mouseleave: 8,
  mousewithin: 9,
  idle: 10,
  startmovie: 11,
  stopmovie: 12,
  stepmovie: 13,
  enterframe: 14,
  exitframe: 15,
  activatewindow: 16,
  deactivatewindow: 17,
  closewindow: 18,
  openwindow: 19,
  movewindow: 20,
  zoomwindow: 21,
  resizewindow: 22,
  rightmousedown: 23,
  rightmouseup: 24
}

// From 8.5, handlers record how deep their stack goes, counted along the
// bytecode. Argument lists stay on the stack under their count, which calls
// and lists take with them. 8.5.0 counts nothing taken by method calls, `set`
// and `pop`, which 8.5.1 corrects:
function getStackHeight(instructions, compilerVersion) {
  const isCorrected = compilerVersion >= 8.51
  const argLists = []
  let depth = 0
  let height = 0
  // Variable references take the member's number and cast for fields:
  const getReferenceSize = kind => (kind === 6 ? 2 : 1)
  // `get` and `set` find the property's id in the instruction before them:
  let previous = null
  for (const instruction of instructions) {
    const { name, argument, isExit } = instruction
    if (name === 'get' && isCorrected) {
      depth -= getPropertyArgs(argument, previous.argument ?? 0)
    } else if (name in stackChanges) {
      depth += stackChanges[name]
    } else if (name === 'pushArgList' || name === 'pushArgListNoRet') {
      argLists.push({ count: argument, hasResult: name === 'pushArgList' })
      depth += 1
    } else if (name === 'pushList' || name === 'pushPropList') {
      depth -= argLists.pop().count
    } else if (name === 'objCall' && !isCorrected) {
      argLists.pop()
    } else if (['extCall', 'objCall', 'localCall', 'tellCall'].includes(name)) {
      const { count, hasResult } = argLists.pop()
      depth += (hasResult ? 1 : 0) - count - 1
    } else if (name === 'set') {
      depth -= isCorrected
        ? 2 + getPropertyArgs(argument, previous.argument)
        : 0
    } else if (name === 'pop') {
      depth -= isCorrected && !isExit ? argument : 0
    } else if (name === 'pushChunkVarRef') {
      depth += 1 - getReferenceSize(argument)
    } else if (name === 'put') {
      depth -= 1 + getReferenceSize(argument & 15)
    } else if (name === 'putChunk') {
      depth -= 9 + getReferenceSize(argument & 15)
    } else if (name === 'deleteChunk') {
      depth -= 8 + getReferenceSize(argument)
    } else {
      throw new Error(`Unsupported Lingo opcode: '${name}'.`)
    }
    height = Math.max(height, depth)
    previous = instruction
  }
  return height
}

// The values that `the` properties take from the stack, by their type and id:
function getPropertyArgs(type, id) {
  if (type === 0x00) {
    // `the last char of s` and the other chunks of strings:
    return id >= 12 ? 1 : 0
  } else if (type === 0x08) {
    // `the number of members of castLib c`:
    return id === 0x02 ? 1 : 0
  } else if (type === 0x01 || type === 0x04 || type === 0x06) {
    // Chunk counts, sounds and sprites:
    return 1
  } else if (type >= 0x09 && type <= 0x15) {
    // Members take their number and cast, and chunks of them their ranges:
    const isChunk = type === 0x0a || type === 0x0c || type === 0x15
    return isChunk ? 10 : 2
  } else {
    return 0
  }
}

const stackChanges = {
  ...Object.fromEntries(
    [
      'pushZero', 'pushInt8', 'pushInt16', 'pushInt32', 'pushFloat32',
      'pushCons', 'pushSymb', 'pushVarRef', 'getLocal', 'getParam',
      'getGlobal', 'getProp', 'getMovieProp', 'getTopLevelProp', 'peek'
    ].map(name => [name, 1])
  ),
  ...Object.fromEntries(
    [
      'add', 'sub', 'mul', 'div', 'mod', 'eq', 'ntEq', 'lt', 'ltEq', 'gt',
      'gtEq', 'and', 'or', 'joinStr', 'joinPadStr', 'containsStr',
      'contains0Str', 'setLocal', 'setGlobal', 'setProp', 'setParam',
      'setMovieProp', 'jmpIfZ', 'startTell', 'getField'
    ].map(name => [name, -1])
  ),
  ...Object.fromEntries(
    [
      'inv', 'not', 'getObjProp', 'getChainedProp', 'theBuiltin', 'get',
      'swap', 'jmp', 'endRepeat', 'ret', 'endTell'
    ].map(name => [name, 0])
  ),
  setObjProp: -2,
  getChunk: -8,
  hiliteChunk: -10
}

function isMemberReference(node) {
  const { callee } = node.type === 'Chunk' ? node.object : node
  return ['member', 'field', 'script'].includes(callee?.toLowerCase())
}
