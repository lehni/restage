import { parseScript } from './parse.js'
import * as values from './values.js'
import { builtInNames } from './names.js'

// Lingo's operators that differ from JS's, as calls into the value library.
// `and`, `or` and `not` become `&&`, `||` and `!`:
const operatorFunctions = {
  '+': 'sum',
  '-': 'subtract',
  '*': 'multiply',
  '/': 'divide',
  'mod': 'mod',
  '=': 'equals',
  '<>': 'notEquals',
  '<': 'lessThan',
  '<=': 'lessOrEqual',
  '>': 'greaterThan',
  '>=': 'greaterOrEqual',
  '&': 'concat',
  '&&': 'concatWithSpace',
  'contains': 'contains',
  'starts': 'starts'
}

// Functions that return a boolean, so conditions use them as they are:
const booleanFunctions = [
  'equals', 'notEquals', 'lessThan', 'lessOrEqual', 'greaterThan',
  'greaterOrEqual', 'contains', 'starts', 'voidP', 'objectP', 'listP',
  'stringP', 'integerP', 'floatP', 'symbolP', 'inside'
]

const constants = {
  true: 'true',
  false: 'false',
  void: 'undefined',
  empty: `''`,
  return: `'\\r'`,
  tab: `'\\t'`,
  space: `' '`,
  quote: `'"'`
}

const chunkKinds = ['char', 'word', 'item', 'line']

// Names that can't be locals in JS, or that the environment provides:
const reservedNames = [
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false',
  'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new',
  'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try',
  'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static',
  'await', 'arguments', 'eval', 'the', 'globals', 'movie'
]

// Built-in names by their lowercase name, in Director's spelling. The value
// library's functions count too, but not its classes (`Color` isn't
// `sprite.color`):
const builtInSpellings = new Map(
  [
    ...Object.keys(values).filter(name => /^[a-z]/.test(name)),
    ...builtInNames
  ].map(name => [name.toLowerCase(), name])
)

// Compile a movie's scripts together, as spellings and handlers span the
// movie: `setPos` and `SetPos` call the same handler.
export function compileScripts(scripts) {
  const compiler = new MovieCompiler(scripts)
  return compiler.scripts.map(script => compiler.compile(script))
}

// What a movie's scripts know of each other, kept to compile Lingo that comes
// later, as `do` runs it:
export class MovieCompiler {
  constructor(scripts) {
    this.scripts = scripts.map(script => ({
      ...script,
      ast: parseScript(script.source)
    }))
    this.names = new Names()
    this.movieHandlers = new Set()
    for (const { scriptType, ast } of this.scripts) {
      for (const handler of ast.handlers) {
        this.names.spell(handler.name)
        if (scriptType === 'movie') {
          this.movieHandlers.add(handler.name.toLowerCase())
        }
      }
      for (const name of [...ast.properties, ...ast.globals]) {
        this.names.spell(name)
      }
    }
    this.pausing = findPausingHandlers(this.scripts)
  }

  // The first pass finds the environment names the module uses, which the
  // second keeps apart from its locals:
  compile(script) {
    const { names, movieHandlers, pausing } = this
    const parsed = script.ast
      ? script
      : { ...script, ast: parseScript(script.source) }
    const options = { names, movieHandlers, pausing }
    const { uses } = new ScriptCompiler(parsed, options, []).compile()
    return new ScriptCompiler(parsed, options, uses).compile()
  }
}

// Input a loop can wait for: Director keeps drawing and reading the mouse
// while it runs.
const inputNames = new Set([
  'mousedown',
  'stilldown',
  'mouseloc',
  'mouseh',
  'mousev',
  'timer',
  'ticks',
  'milliseconds',
  'keypressed'
])

// Built-in methods that wait for the user, as FileIO's open dialog does:
const pausingMethods = ['displayopen']

// Handlers that loop on input, and the handlers that call them or pausing
// methods by name, pause: they compile to generators the player resumes every
// frame. Returns the pausing handlers and their names.
function findPausingHandlers(scripts) {
  const handlers = scripts.flatMap(({ ast }) => ast.handlers)
  const pausing = { handlers: new Set(), names: new Set(pausingMethods) }
  const add = handler => {
    pausing.handlers.add(handler)
    pausing.names.add(handler.name.toLowerCase())
  }
  for (const handler of handlers) {
    visit(handler.body, node => {
      if (node.type === 'RepeatWhile' && isWaitingForInput(node)) {
        add(handler)
      }
    })
  }
  let count
  do {
    count = pausing.handlers.size
    for (const handler of handlers) {
      visit(handler.body, node => {
        if (pausing.names.has(getCalledName(node)?.toLowerCase())) {
          add(handler)
        }
      })
    }
  } while (pausing.handlers.size > count)
  return pausing
}

function isWaitingForInput({ condition }) {
  let isWaiting = false
  visit(condition, node => {
    if (node.type === 'The' && inputNames.has(node.name.toLowerCase())) {
      isWaiting = true
    }
  })
  return isWaiting
}

function getCalledName(node) {
  return node.type === 'CallExpression'
    ? node.callee
    : node.type === 'MethodCall' || node.type === 'Command'
      ? node.name
      : null
}

// Each name spelled one way across the movie: built-ins as Director spells
// them, the movie's own names as first written.
class Names {
  spellings = new Map()

  spell(name) {
    const key = name.toLowerCase()
    if (!builtInSpellings.has(key) && !this.spellings.has(key)) {
      this.spellings.set(key, name)
    }
    return builtInSpellings.get(key) ?? this.spellings.get(key)
  }
}

class ScriptCompiler {
  constructor(
    { name, scriptType, source, ast },
    { names, movieHandlers, pausing },
    uses
  ) {
    this.name = name
    this.source = source
    this.scriptType = scriptType
    this.ast = ast
    this.names = names
    this.movieHandlers = movieHandlers
    this.pausing = pausing
    this.isClass = scriptType !== 'movie'
    this.handlerNames = new Set(
      ast.handlers.map(handler => handler.name.toLowerCase())
    )
    this.properties = new Map(
      ast.properties.map(name => [name.toLowerCase(), names.spell(name)])
    )
    this.globals = new Set(ast.globals.map(name => name.toLowerCase()))
    this.renamed = new Set([
      ...uses.map(name => name.toLowerCase()),
      ...reservedNames
    ])
    this.uses = new Set()
    this.indent = ''
    this.locals = null
    this.handlerGlobals = null
  }

  compile() {
    const { ast } = this
    const lines = [`// ${this.name}`]
    const body = []
    let comments = [...ast.comments]
    const addComments = line => {
      for (const { text } of comments.filter(comment => comment.line < line)) {
        body.push(`${this.indent}//${text}`)
      }
      comments = comments.filter(comment => comment.line >= line)
    }
    this.indent = '    '
    if (this.isClass) {
      addComments(ast.handlers[0]?.line ?? Infinity)
      for (const name of this.properties.values()) {
        body.push(`${this.indent}${name}`)
      }
    }
    ast.handlers.forEach((handler, index) => {
      if (body.length) {
        body.push('')
      }
      addComments(handler.line)
      body.push(...this.compileHandler(handler))
      if (!this.isClass && index < ast.handlers.length - 1) {
        body[body.length - 1] += ','
      }
    })
    addComments(Infinity)
    // Script objects share Lingo's own methods, as `handler()`:
    const opening = this.isClass
      ? `  return class ${getClassName(this.name)} extends ${
          this.use('ScriptObject')
        } {`
      : '  return {'
    lines.push(this.getDefineLine(), opening)
    lines.push(...body, '  }', '}', '')
    // Lines are strings, or `{ text, line }` where a Lingo line starts. The
    // lines in between map to the Lingo line before them:
    const output = []
    const sourceLines = []
    let sourceLine = null
    for (const line of lines) {
      const text = typeof line === 'string' ? line : line.text
      sourceLine = typeof line === 'string' ? sourceLine : line.line
      for (const part of text.split('\n')) {
        output.push(part)
        sourceLines.push(sourceLine)
      }
    }
    return {
      name: this.name,
      scriptType: this.scriptType,
      code: output.join('\n'),
      map: createSourceMap(sourceLines, this.name, this.source),
      uses: [...this.uses]
    }
  }

  getDefineLine() {
    const names = [...this.uses].sort()
    const line = `export default function define({ ${names.join(', ')} }) {`
    return line.length <= 80
      ? line
      : [
          'export default function define({',
          ...formatList('  ', names, '  '),
          '}) {'
        ].join('\n')
  }

  use(name) {
    this.uses.add(name)
    return name
  }

  compileHandler(handler) {
    const { indent } = this
    const params =
      this.isClass && handler.params[0]?.toLowerCase() === 'me'
        ? handler.params.slice(1)
        : handler.params
    this.handlerGlobals = new Set(
      handler.globals.map(name => name.toLowerCase())
    )
    this.locals = this.findLocals(handler, params)
    const paramNames = params.map(name => this.locals.get(name.toLowerCase()))
    const declared = [...this.locals.values()].filter(
      name => !paramNames.includes(name)
    )
    const prefix = this.pausing.handlers.has(handler) ? '*' : ''
    const lines = [
      {
        text: `${indent}${prefix}${this.names.spell(handler.name)}(${
          paramNames.join(', ')
        }) {${formatComment(handler.trailingComment)}`,
        line: handler.line
      }
    ]
    this.indent = indent + '  '
    if (declared.length) {
      lines.push(
        ...formatList(`${this.indent}let `, declared, `${this.indent}  `)
      )
    }
    lines.push(...this.compileStatements(handler.body))
    this.indent = indent
    lines.push(`${indent}}`)
    return lines
  }

  // Lingo's locals are the handler's parameters and every other name that
  // is neither a global nor a property, spelled as first written. A name
  // that is a handler and never assigned is a call instead:
  findLocals(handler, params) {
    const assigned = new Set()
    const read = []
    visit(handler.body, node => {
      if (node.type === 'Assign' && node.target.type === 'Identifier') {
        assigned.add(node.target.name.toLowerCase())
      } else if (node.type === 'RepeatWith' || node.type === 'RepeatIn') {
        assigned.add(node.variable.toLowerCase())
        read.push(node.variable)
      } else if (node.type === 'Put' && node.target?.type === 'Identifier') {
        assigned.add(node.target.name.toLowerCase())
      } else if (node.type === 'Case' && !isSimple(node.subject)) {
        read.push('caseValue')
        assigned.add('casevalue')
      }
      if (node.type === 'Identifier') {
        read.push(node.name)
      }
    })
    const locals = new Map()
    for (const name of [...params, ...read]) {
      const key = name.toLowerCase()
      const isLocal = (
        params.some(param => param.toLowerCase() === key) ||
        !this.isGlobal(key) &&
        !(this.isClass && this.properties.has(key)) &&
        (assigned.has(key) || !this.isHandler(key))
      )
      if (isLocal && !locals.has(key)) {
        locals.set(key, this.renamed.has(key) ? `${name}_` : name)
      }
    }
    return locals
  }

  isGlobal(key) {
    return this.globals.has(key) || this.handlerGlobals.has(key)
  }

  isHandler(key) {
    return this.handlerNames.has(key) || this.movieHandlers.has(key)
  }

  // A statement's first line maps back to its Lingo line, see `compile()`:
  compileStatements(statements) {
    return statements.flatMap(statement => {
      const [first, ...rest] = this.compileStatement(statement)
      return first ? [{ text: first, line: statement.line }, ...rest] : []
    })
  }

  // Compile a block one level deeper:
  compileBlock(statements) {
    const { indent } = this
    this.indent += '  '
    const lines = this.compileStatements(statements)
    this.indent = indent
    return lines
  }

  compileStatement(statement) {
    const { indent } = this
    const { type, trailingComment } = statement
    const comment = formatComment(trailingComment)
    if (type === 'Comment') {
      return [`${indent}//${statement.text.trimEnd()}`]
    } else if (type === 'Global') {
      return comment ? [`${indent}${comment.trim()}`] : []
    } else if (type === 'If') {
      return this.compileIf(statement)
    } else if (type === 'Case') {
      return this.compileCase(statement)
    } else if (type === 'RepeatWith') {
      const variable = this.compileIdentifier(statement.variable)
      const [comparison, step] = statement.down ? ['>=', '--'] : ['<=', '++']
      return [
        `${indent}for (${variable} = ${
          this.compileExpression(statement.from)
        }; ${variable} ${comparison} ${
          this.compileExpression(statement.to)
        }; ${variable}${step}) {${comment}`,
        ...this.compileBlock(statement.body),
        `${indent}}`
      ]
    } else if (type === 'RepeatIn') {
      return [
        `${indent}for (${this.compileIdentifier(statement.variable)} of ${
          this.compileExpression(statement.list)
        }) {${comment}`,
        ...this.compileBlock(statement.body),
        `${indent}}`
      ]
    } else if (type === 'RepeatWhile') {
      // A loop that waits for input lets a frame pass first, also when the
      // body ends in `next repeat`:
      return [
        `${indent}while (${
          this.compileCondition(statement.condition)
        }) {${comment}`,
        ...(isWaitingForInput(statement) ? [`${indent}  yield`] : []),
        ...this.compileBlock(statement.body),
        `${indent}}`
      ]
    } else if (type === 'Tell') {
      return [
        `${indent}${this.use('tell')}(${
          this.compileExpression(statement.target)
        }, () => {${comment}`,
        ...this.compileBlock(statement.body),
        `${indent}})`
      ]
    } else {
      // Without semicolons, a statement that starts with a parenthesis or a
      // bracket would continue the line before:
      const text = this.compileSimpleStatement(statement)
      const separator = /^[([]/.test(text) ? ';' : ''
      return [`${indent}${separator}${text}${comment}`]
    }
  }

  compileSimpleStatement(statement) {
    const { type } = statement
    if (type === 'Assign') {
      return this.compileAssignment(
        statement.target,
        this.compileExpression(statement.value)
      )
    } else if (type === 'Call') {
      return this.compileExpression(statement.expression)
    } else if (type === 'Command') {
      // `pass` leaves the handler, and its result tells the player to send
      // the event on:
      const name = statement.name.toLowerCase()
      const [target] = statement.args
      // `hilite char 2 to 4 of field f` selects in the field's member:
      return name === 'pass'
        ? `return ${this.use('pass')}`
        : name === 'hilite' && target?.type === 'Chunk'
          ? `${this.use('hilite')}(${
              this.compileExpression(target.object, true)
            }, ${this.compileChunkRange(target)})`
          : this.compileCall(statement.name, statement.args)
    } else if (type === 'Put') {
      return this.compilePut(statement)
    } else if (type === 'Delete') {
      return this.compileChunkUpdate('deleteChunk', statement.target, null)
    } else if (type === 'Go') {
      // A movie without a frame starts at its first:
      const { target, movie } = statement
      return `${this.use('go')}(${
        [target ?? { type: 'Number', value: 1, isFloat: false }, movie]
          .filter(Boolean)
          .map(node => this.compileExpression(node))
          .join(', ')
      })`
    } else if (type === 'Return') {
      return statement.value
        ? `return ${this.compileExpression(statement.value)}`
        : 'return'
    } else if (type === 'Exit') {
      return 'return'
    } else if (type === 'ExitRepeat') {
      return 'break'
    } else if (type === 'NextRepeat') {
      return 'continue'
    } else {
      throw new Error(`Unsupported Lingo statement: '${type}'.`)
    }
  }

  compileAssignment(target, value) {
    const { type } = target
    if (type === 'Index') {
      return `${this.use('setAt')}(${
        this.compileExpression(target.object)
      }, ${this.compileExpression(target.index)}, ${value})`
    } else if (type === 'Chunk') {
      return this.compileChunkUpdate('putInto', target, value)
    } else if (type === 'Property' && target.object.type === 'Chunk') {
      // `member.line[2].color = c` styles a chunk of the member's text:
      const { object } = target.object
      return `${this.use('setChunkProperty')}(${
        this.compileExpression(object)
      }, ${
        this.compileChunkRange(target.object)
      }, '${this.names.spell(target.name)}', ${value})`
    } else if (
      type === 'Identifier' ||
      type === 'Property' ||
      type === 'The'
    ) {
      return `${this.compileExpression(target, true)} = ${value}`
    } else {
      throw new Error(`Unsupported Lingo assignment: '${type}'.`)
    }
  }

  // `put x into s.char[2]` and `delete s.line[1]` replace the string in its
  // variable or property; a member changes its own text:
  compileChunkUpdate(name, target, value) {
    const isChunk = target.type === 'Chunk'
    const object = isChunk ? target.object : target
    const base = this.compileExpression(object, true)
    const args = [base]
    if (value !== null) {
      args.push(value)
    }
    if (isChunk) {
      args.push(this.compileChunkRange(target))
    }
    const call = `${this.use(name)}(${args.join(', ')})`
    return isAssignable(object) ? `${base} = ${call}` : call
  }

  // A chunk's kind and range, as `['line', 2]`:
  compileChunkRange({ kind, index, end }) {
    return `['${kind}', ${
      [index, end]
        .filter(Boolean)
        .map(node => this.compileExpression(node))
        .join(', ')
    }]`
  }

  compilePut({ value, position, target }) {
    const compiled = this.compileExpression(value)
    if (position) {
      const name = {
        into: 'putInto',
        after: 'putAfter',
        before: 'putBefore'
      }[position]
      return this.compileChunkUpdate(name, target, compiled)
    } else {
      return `${this.use('put')}(${compiled})`
    }
  }

  compileIf(statement, isElse = false) {
    const { indent } = this
    const lines = [
      `${indent}${isElse ? '} else if' : 'if'} (${
        this.compileCondition(statement.condition)
      }) {${formatComment(statement.trailingComment)}`,
      ...this.compileBlock(statement.then)
    ]
    const [first] = statement.else ?? []
    if (statement.else?.length === 1 && first.type === 'If') {
      lines.push(...this.compileIf(first, true))
    } else {
      if (statement.else) {
        lines.push(`${indent}} else {`, ...this.compileBlock(statement.else))
      }
      lines.push(`${indent}}`)
    }
    return lines
  }

  // `case` compares with Lingo's `=`, so it becomes an if chain:
  compileCase(statement) {
    const { indent } = this
    const lines = []
    let subject = this.compileExpression(statement.subject)
    if (!isSimple(statement.subject)) {
      const name = this.locals.get('casevalue')
      lines.push(
        `${indent}${name} = ${subject}${
          formatComment(statement.trailingComment)
        }`
      )
      subject = name
    }
    const equals = this.use('equals')
    statement.branches.forEach(({ labels, body }, index) => {
      const condition = labels.map(
        label => `${equals}(${subject}, ${this.compileExpression(label)})`
      ).join(' || ')
      lines.push(
        `${indent}${index ? '} else if' : 'if'} (${condition}) {`,
        ...this.compileBlock(body)
      )
    })
    if (statement.otherwise) {
      if (statement.branches.length) {
        lines.push(
          `${indent}} else {`,
          ...this.compileBlock(statement.otherwise),
          `${indent}}`
        )
      } else {
        lines.push(...this.compileStatements(statement.otherwise))
      }
    } else if (statement.branches.length) {
      lines.push(`${indent}}`)
    }
    return lines
  }

  // Conditions take Lingo's truth: comparisons and predicates as they are,
  // anything else through `isTrue()`:
  compileCondition(node) {
    const code = this.compileExpression(node)
    return this.isBoolean(node) ? code : `${this.use('isTrue')}(${code})`
  }

  isBoolean(node) {
    const { type, operator } = node
    return (
      type === 'Binary' && (
        operator === 'and' ||
        operator === 'or' ||
        booleanFunctions.includes(operatorFunctions[operator])
      ) ||
      type === 'Unary' && operator === 'not' ||
      type === 'Constant' && (node.name === 'true' || node.name === 'false') ||
      type === 'CallExpression' &&
      !this.isHandler(node.callee.toLowerCase()) &&
      booleanFunctions.includes(this.names.spell(node.callee))
    )
  }

  compileExpression(node, isTarget = false) {
    const { type } = node
    if (type === 'Number') {
      return node.isFloat
        ? `${this.use('float')}(${node.value})`
        : String(node.value)
    } else if (type === 'String') {
      return formatString(node.value)
    } else if (type === 'Symbol') {
      return `${this.use('symbol')}(${formatString(node.name)})`
    } else if (type === 'Constant') {
      return node.name === 'pi'
        ? `${this.use('float')}(Math.PI)`
        : constants[node.name]
    } else if (type === 'Me') {
      return this.isClass ? 'this' : this.locals.get('me') ?? 'me'
    } else if (type === 'Identifier') {
      return this.compileIdentifier(node.name, isTarget)
    } else if (type === 'The') {
      // `the long time` and the other formats have two words:
      const spelling = this.names.spell(node.name)
      const name = `${this.use('the')}${
        spelling.includes(' ') ? `[${formatString(spelling)}]` : `.${spelling}`
      }`
      return node.of ? `${name}(${this.compileExpression(node.of)})` : name
    } else if (type === 'Binary') {
      return this.compileBinary(node)
    } else if (type === 'Unary') {
      return this.compileUnary(node)
    } else if (type === 'Property') {
      const object = this.compileExpression(node.object)
      // Lingo counts chunks by their plural names too, as in `s.items.count`:
      const kind = node.name.toLowerCase()
      return chunkKinds.includes(kind.replace(/s$/, '')) && !isTarget
        ? `${this.use('chunks')}(${object}, '${kind}')`
        : kind === 'ilk'
          ? this.compileCall('ilk', [node.object], node)
          : `${object}.${this.names.spell(node.name)}`
    } else if (type === 'Index') {
      if (node.end) {
        throw new Error(`Unsupported Lingo range at line ${node.line}.`)
      }
      return `${this.use('getAt')}(${
        this.compileExpression(node.object)
      }, ${this.compileExpression(node.index)})`
    } else if (type === 'Chunk') {
      const args = [node.object, node.index, node.end].filter(Boolean).map(
        node => this.compileExpression(node)
      )
      args.splice(1, 0, `'${node.kind}'`)
      return `${this.use('chunk')}(${args.join(', ')})`
    } else if (type === 'CallExpression') {
      // `field x` writes to the member, and reads its text:
      return node.callee.toLowerCase() === 'field'
        ? `${this.compileCall('member', node.args, node)}${
            isTarget ? '' : '.text'
          }`
        : this.compileCall(node.callee, node.args, node)
    } else if (
      type === 'MethodCall' &&
      node.name.toLowerCase() === 'count' &&
      !node.args.length
    ) {
      // `list.count()` is `list.count`:
      return this.compileExpression({ ...node, type: 'Property' })
    } else if (type === 'MethodCall' && node.name.toLowerCase() === 'ilk') {
      // Every value has its ilk, not only objects:
      return this.compileCall(node.name, [node.object, ...node.args], node)
    } else if (type === 'MethodCall' && node.name.toLowerCase() === 'new') {
      // `script("x").new()` is `new(script "x")`:
      return this.compileCall(node.name, [node.object, ...node.args], node)
    } else if (type === 'MethodCall') {
      return this.compilePausing(
        node.name,
        `${this.compileExpression(node.object)}.${
          this.names.spell(node.name)
        }(${this.compileItems(node.args, node)})`
      )
    } else if (type === 'List') {
      return `${this.use('list')}(${this.compileItems(node.items, node)})`
    } else if (type === 'PropList') {
      return `${this.use('propList')}(${this.compileItems(node.entries, node)})`
    } else {
      throw new Error(`Unsupported Lingo expression: '${type}'.`)
    }
  }

  compileIdentifier(name, isTarget = false) {
    const key = name.toLowerCase()
    const local = this.locals.get(key)
    if (local) {
      return local
    } else if (this.isGlobal(key)) {
      return `${this.use('globals')}.${this.names.spell(name)}`
    } else if (this.isClass && this.properties.has(key)) {
      return `this.${this.properties.get(key)}`
    } else if (isTarget) {
      throw new Error(`Unable to assign to '${name}'.`)
    } else {
      // A handler named without parens is called:
      return this.compileCall(name, [])
    }
  }

  // Calls go to a handler of this script first, then to the movie's
  // handlers, then to Lingo's own functions, as ScummVM's `getHandler()`
  // looks them up:
  compileCall(name, args, node = null) {
    const key = name.toLowerCase()
    const spelling = this.names.spell(name)
    // `scrollTo me, 2` calls the handler on me, which it takes as `this`:
    const isOwnCall = (
      this.isClass &&
      this.handlerNames.has(key) &&
      args[0]?.type === 'Me'
    )
    let items = this.compileItems(isOwnCall ? args.slice(1) : args, node)
    if (key === 'value') {
      items += `, ${this.use('globals')}`
    }
    // `new()` makes an object, also in scripts with their own `new` handler,
    // and `do` runs Lingo, under a name JS allows:
    const callee =
      key === 'new'
        ? this.use('newObject')
        : key === 'do'
          ? this.use('doLingo')
          : this.handlerNames.has(key)
            ? `${this.isClass ? 'this' : this.use('movie')}.${spelling}`
            : this.movieHandlers.has(key)
              ? `${this.use('movie')}.${spelling}`
              : this.use(spelling)
    return this.compilePausing(name, `${callee}(${items})`)
  }

  // A call of a pausing handler's name pauses with it. Other handlers of the
  // same name don't pause, so `runHandler()` takes both:
  compilePausing(name, call) {
    return this.pausing.names.has(name.toLowerCase())
      ? `(yield* ${this.use('runHandler')}(${call}))`
      : call
  }

  // Arguments and list items, one per line when the Lingo had them on
  // several lines:
  compileItems(items, node) {
    const compile = item =>
      Array.isArray(item)
        ? `[${item.map(entry => this.compileExpression(entry)).join(', ')}]`
        : this.compileExpression(item)
    const isMultiline = (
      node &&
      items.some(
        item => getStartLine(Array.isArray(item) ? item[0] : item) > node.line
      )
    )
    if (isMultiline) {
      const { indent } = this
      this.indent += '  '
      const lines = items.map(item => `${this.indent}${compile(item)}`)
      this.indent = indent
      return `\n${lines.join(',\n')}\n${indent}`
    } else {
      return items.map(compile).join(', ')
    }
  }

  compileBinary({ operator, left, right }) {
    if (operator === 'and' || operator === 'or') {
      const compileOperand = node => {
        const code = this.compileCondition(node)
        // `or` and `and` group left to right in Lingo, so an `or` inside an
        // `and` needs parens in JS:
        return operator === 'and' && isLogical(node, ['or'])
          ? `(${code})`
          : code
      }
      return `${compileOperand(left)} ${
        operator === 'and' ? '&&' : '||'
      } ${compileOperand(right)}`
    } else {
      return `${this.use(operatorFunctions[operator])}(${
        this.compileExpression(left)
      }, ${this.compileExpression(right)})`
    }
  }

  compileUnary({ operator, operand }) {
    if (operator === 'not') {
      const code = this.compileCondition(operand)
      return isLogical(operand, ['and', 'or']) ? `!(${code})` : `!${code}`
    } else if (operator === '+') {
      return this.compileExpression(operand)
    } else if (operand.type === 'Number') {
      return operand.isFloat
        ? `${this.use('float')}(-${operand.value})`
        : `-${operand.value}`
    } else {
      return `${this.use('negate')}(${this.compileExpression(operand)})`
    }
  }
}

function visit(node, callback) {
  if (Array.isArray(node)) {
    for (const item of node) {
      visit(item, callback)
    }
  } else if (node && typeof node === 'object') {
    if (node.type) {
      callback(node)
    }
    for (const value of Object.values(node)) {
      visit(value, callback)
    }
  }
}

// Expressions that read a value without side effects, so `case` can repeat
// them:
function isSimple(node) {
  return (
    node.type === 'Identifier' ||
    node.type === 'Me' ||
    node.type === 'The' && !node.of ||
    node.type === 'Property' && isSimple(node.object)
  )
}

function isLogical(node, operators) {
  return node.type === 'Binary' && operators.includes(node.operator)
}

function isAssignable(node) {
  return node.type === 'Identifier' || node.type === 'Property'
}

function getStartLine(node) {
  return node.type === 'Binary'
    ? getStartLine(node.left)
    : ['Property', 'Index', 'Chunk', 'MethodCall'].includes(node.type)
      ? getStartLine(node.object)
      : node.line
}

function getClassName(name) {
  const className = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(word => word[0].toUpperCase() + word.slice(1))
    .join('')
  return /^\p{L}/u.test(className) ? className : `Script${className}`
}

function formatString(value) {
  return `'${value.replace(/[\\']/g, '\\$&')}'`
}

function formatComment(comment) {
  return comment === null || comment === undefined
    ? ''
    : ` //${comment.trimEnd()}`
}

// Names separated by commas, in lines of up to 80 columns: the first line
// starts with `start`, the others with `indent`:
function formatList(start, names, indent) {
  const lines = [start]
  names.forEach((name, index) => {
    const item = index < names.length - 1 ? `${name},` : name
    const last = lines.at(-1)
    if (last === start) {
      lines[lines.length - 1] += item
    } else if (`${last} ${item}`.length > 80) {
      lines.push(indent + item)
    } else {
      lines[lines.length - 1] += ` ${item}`
    }
  })
  return lines
}

// A version 3 source map with one segment per generated line, at its start,
// pointing to the start of its Lingo line:
function createSourceMap(sourceLines, name, source) {
  let previousLine = 0
  const mappings = sourceLines.map(line => {
    if (line === null) {
      return ''
    } else {
      const delta = line - 1 - previousLine
      previousLine = line - 1
      return `AA${encodeVlq(delta)}A`
    }
  })
  return {
    version: 3,
    file: `${name}.js`,
    sources: [`${name}.lingo`],
    sourcesContent: [source],
    names: [],
    mappings: mappings.join(';')
  }
}

const base64Digits =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function encodeVlq(value) {
  let vlq = value < 0 ? (-value << 1) | 1 : value << 1
  let result = ''
  do {
    let digit = vlq & 31
    vlq >>>= 5
    if (vlq) {
      digit |= 32
    }
    result += base64Digits[digit]
  } while (vlq)
  return result
}
