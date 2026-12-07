import { tokenize } from './tokenize.js'

// Binary operators by precedence, lowest first, as in ScummVM's Lingo
// grammar. `and` and `or` share a level, so they group left to right:
const binaryOperators = [
  ['and', 'or'],
  ['=', '<>', '<', '>', '<=', '>=', 'contains', 'starts'],
  ['&', '&&'],
  ['+', '-'],
  ['*', '/', 'mod']
]

const constants = [
  'true', 'false', 'void', 'empty', 'return', 'enter', 'tab', 'space', 'pi',
  'quote'
]

const chunkKinds = ['char', 'word', 'item', 'line']

const goSymbols = ['previous', 'loop', 'next']

// Functions that also take their argument without parens: `script "x"`,
// `xtra "fileio"`, `the number of member aName`:
const referenceFunctions = [
  'script', 'xtra', 'castlib', 'member', 'sprite', 'field'
]

// The formats of `the time` and `the date`, by the words that name them:
const timeFormats = {
  short: 'short',
  long: 'long',
  abbr: 'abbr',
  abbrev: 'abbr',
  abbreviated: 'abbr'
}

// Words that end an expression, so they are never a reference's argument:
const keywords = [
  'and', 'or', 'not', 'mod', 'contains', 'starts', 'of', 'to', 'into',
  'after', 'before', 'then', 'else', 'down', 'in'
]

export function parseScript(source) {
  return new Parser(source).parseScript()
}

export function parseExpression(source) {
  const parser = new Parser(source)
  const expression = parser.parseExpression()
  parser.endLine()
  if (parser.token.type !== 'end') {
    parser.fail()
  }
  return expression
}

// `the number of words of s`, as `s.word.count`:
export function getChunkCount(object, kind, line) {
  return {
    type: 'Property',
    object: { type: 'Property', object, name: kind, line },
    name: 'count',
    isThe: true,
    line
  }
}

// `the last word of s`, as `s.word[s.word.count]`:
export function getLastChunk(object, kind, line) {
  return {
    type: 'Chunk',
    object,
    kind,
    index: getChunkCount(object, kind, line),
    end: null,
    isThe: true,
    line
  }
}

class Parser {
  constructor(source) {
    this.tokens = tokenize(source)
    this.index = 0
    this.globals = null
    this.isChunkIndex = false
  }

  get token() {
    return this.tokens[this.index]
  }

  next() {
    return this.tokens[this.index++]
  }

  isWord(word, token = this.token) {
    return token.type === 'identifier' && token.value.toLowerCase() === word
  }

  isNextWord(word) {
    return this.isWord(word, this.tokens[this.index + 1])
  }

  isOperator(operator, token = this.token) {
    return token.type === 'operator' && token.value === operator
  }

  isLineEnd() {
    return ['newline', 'comment', 'end'].includes(this.token.type)
  }

  acceptWord(word) {
    const isWord = this.isWord(word)
    if (isWord) {
      this.index++
    }
    return isWord
  }

  acceptOperator(operator) {
    const isOperator = this.isOperator(operator)
    if (isOperator) {
      this.index++
    }
    return isOperator
  }

  expectWord(word) {
    if (!this.acceptWord(word)) {
      this.fail()
    }
  }

  expectOperator(operator) {
    if (!this.acceptOperator(operator)) {
      this.fail()
    }
  }

  fail(token = this.token) {
    throw new SyntaxError(
      `Invalid Lingo at line ${token.line}: '${token.value ?? token.type}'.`
    )
  }

  // Consume the end of a line and return its trailing comment, if any:
  endLine() {
    const comment = this.token.type === 'comment' ? this.next().value : null
    if (this.token.type === 'newline') {
      this.next()
    } else if (this.token.type !== 'end') {
      this.fail()
    }
    return comment
  }

  parseName() {
    const token = this.next()
    if (token.type !== 'identifier') {
      this.fail(token)
    }
    return token.value
  }

  // Director lets a list of names end in a comma, or be empty:
  parseNames() {
    const names = []
    while (!this.isLineEnd()) {
      names.push(this.parseName())
      if (!this.acceptOperator(',')) {
        break
      }
    }
    return names
  }

  parseScript() {
    const script = {
      type: 'Script',
      globals: [],
      properties: [],
      handlers: [],
      comments: []
    }
    while (this.token.type !== 'end') {
      const { type, value, line } = this.token
      if (type === 'newline') {
        this.next()
      } else if (type === 'comment') {
        script.comments.push({ text: value, line })
        this.next()
      } else if (this.acceptWord('global')) {
        script.globals.push(...this.parseNames())
        this.endLine()
      } else if (this.acceptWord('property')) {
        script.properties.push(...this.parseNames())
        this.endLine()
      } else if (this.isWord('on')) {
        script.handlers.push(this.parseHandler())
      } else {
        this.fail()
      }
    }
    return script
  }

  parseHandler() {
    const { line } = this.next()
    const name = this.parseName()
    const hasParens = this.acceptOperator('(')
    const params =
      this.isLineEnd() || this.isOperator(')')
        ? []
        : this.parseNames()
    if (hasParens) {
      this.expectOperator(')')
    }
    const trailingComment = this.endLine()
    this.globals = []
    // Old scripts may leave out `end` before the next handler, and have
    // `end if`s that close nothing:
    const body = this.parseBlock(['end', 'on'])
    while (this.isWord('end') && this.isNextWord('if')) {
      this.index += 2
      this.endLine()
      body.push(...this.parseBlock(['end', 'on']))
    }
    const endLine = this.token.line
    if (this.acceptWord('end')) {
      // `end` may repeat the handler's name, and Director ignores what
      // follows it, as in `end beginSprite me`:
      while (!this.isLineEnd()) {
        this.next()
      }
      this.endLine()
    }
    return {
      type: 'Handler',
      name,
      params,
      globals: this.globals,
      body,
      line,
      endLine,
      trailingComment
    }
  }

  // Parse lines until one starts with one of the given words:
  parseBlock(words) {
    const body = []
    while (!words.some(word => this.isWord(word))) {
      if (this.token.type === 'end') {
        // Handlers may end with the script, as they may at the next `on`:
        if (words.includes('on')) {
          break
        }
        this.fail()
      }
      body.push(...this.parseLine())
    }
    return body
  }

  parseLine() {
    const { type, value, line } = this.token
    if (type === 'newline') {
      this.next()
      return []
    } else if (type === 'comment') {
      this.endLine()
      return [{ type: 'Comment', text: value, line }]
    } else {
      return [this.parseStatement()]
    }
  }

  parseStatement() {
    const { line } = this.token
    if (this.isWord('if')) {
      return this.parseIf()
    } else if (this.isWord('case')) {
      return this.parseCase()
    } else if (this.isWord('repeat')) {
      return this.parseRepeat()
    } else if (this.isWord('tell') && this.isTellBlock()) {
      return this.parseTellBlock()
    } else if (this.acceptWord('global')) {
      const names = this.parseNames()
      this.globals.push(...names)
      return { type: 'Global', names, line, trailingComment: this.endLine() }
    } else {
      const statement = this.parseSimpleStatement()
      statement.trailingComment = this.endLine()
      return statement
    }
  }

  // A statement that fits on one line, as after `then` or `else`:
  parseSimpleStatement() {
    const { line } = this.token
    if (this.acceptWord('put')) {
      const value = this.parseExpression()
      // `put a, b` shows several values, as a call to `put`:
      if (this.isOperator(',')) {
        const args = [value]
        while (this.acceptOperator(',')) {
          args.push(this.parseExpression())
        }
        return {
          type: 'Call',
          expression: { type: 'CallExpression', callee: 'put', args, line },
          line
        }
      }
      const position = ['into', 'after', 'before'].find(
        word => this.acceptWord(word)
      ) ?? null
      const target = position ? this.parseExpression() : null
      return { type: 'Put', value, position, target, line }
    } else if (this.acceptWord('set')) {
      // `set x to 1`, the assignment before `x = 1`:
      const target = this.parsePostfix()
      if (!this.acceptWord('to')) {
        this.expectOperator('=')
      }
      return { type: 'Assign', target, value: this.parseExpression(), line }
    } else if (this.acceptWord('delete')) {
      // `delete` deletes chunks, and calls a `delete` handler on all else,
      // as in `delete me`:
      const target = this.parseExpression()
      return target.type === 'Chunk'
        ? { type: 'Delete', target, line }
        : { type: 'Command', name: 'delete', args: [target], line }
    } else if (this.acceptWord('go')) {
      this.acceptWord('to')
      return { type: 'Go', ...this.parseFrameAndMovie(line), line }
    } else if (
      this.isWord('play') &&
      (this.isNextWord('frame') || this.isNextWord('movie'))
    ) {
      // `play movie m` plays its first frame, as `go` goes to it:
      this.next()
      const { target, movie } = this.parseFrameAndMovie(line)
      const args = [
        target ?? { type: 'Number', value: 1, isFloat: false, line },
        ...(movie ? [movie] : [])
      ]
      return { type: 'Command', name: 'play', args, line }
    } else if (this.isWord('play') && this.isNextWord('done')) {
      // `play done` returns from the last `play`:
      this.index += 2
      return { type: 'Command', name: 'play', args: [], line }
    } else if (this.acceptWord('tell')) {
      const target = this.parseExpression()
      this.expectWord('to')
      return { type: 'Tell', target, body: [this.parseSimpleStatement()], line }
    } else if (this.acceptWord('exit')) {
      return this.acceptWord('repeat')
        ? { type: 'ExitRepeat', line }
        : { type: 'Exit', line }
    } else if (this.isWord('next') && this.isNextWord('repeat')) {
      this.index += 2
      return { type: 'NextRepeat', line }
    } else if (this.acceptWord('return')) {
      const value = this.isLineEnd() ? null : this.parseExpression()
      return { type: 'Return', value, line }
    } else {
      return this.parseAssignOrCall()
    }
  }

  parseAssignOrCall() {
    const { line } = this.token
    const target = this.parsePostfix(this.isListCommand())
    if (this.acceptOperator('=')) {
      return { type: 'Assign', target, value: this.parseExpression(), line }
    } else if (
      target.type === 'CallExpression' ||
      target.type === 'MethodCall'
    ) {
      if (!this.isLineEnd()) {
        this.fail()
      }
      return { type: 'Call', expression: target, line }
    } else if (target.type === 'Identifier') {
      // A command: `updateStage`, `sort list`, `cursor -1`:
      const args = this.isLineEnd() ? [] : this.parseExpressions()
      return { type: 'Command', name: target.name, args, line }
    } else {
      this.fail()
    }
  }

  parseIf() {
    const { line } = this.next()
    const condition = this.parseExpression()
    this.expectWord('then')
    const statement = { type: 'If', condition, then: null, else: null, line }
    if (this.isLineEnd()) {
      // A block, closed by `end if` or by an else:
      statement.trailingComment = this.endLine()
      statement.then = this.parseBlock(['end', 'else'])
      if (this.acceptWord('end')) {
        this.expectWord('if')
        this.endLine()
      } else {
        this.parseElse(statement)
      }
    } else {
      // A single line, which the next line may continue with an else, unless
      // a blank line comes between them:
      statement.then = [this.parseSimpleStatement()]
      statement.trailingComment = this.endLine()
      if (this.isWord('else')) {
        this.parseElse(statement)
      }
    }
    return statement
  }

  parseElse(statement) {
    statement.elseLine = this.next().line
    if (this.isWord('if')) {
      statement.else = [this.parseIf()]
    } else if (this.isLineEnd()) {
      this.endLine()
      statement.else = this.parseBlock(['end'])
      this.next()
      this.expectWord('if')
      this.endLine()
    } else {
      // A single-line else ends the if, also a block if:
      const elseStatement = this.parseSimpleStatement()
      elseStatement.trailingComment = this.endLine()
      statement.else = [elseStatement]
    }
  }

  parseCase() {
    const { line } = this.next()
    const subject = this.parseExpression()
    this.expectWord('of')
    const statement = {
      type: 'Case',
      subject,
      branches: [],
      otherwise: null,
      line,
      trailingComment: this.endLine()
    }
    // Lines before the first label hold nothing but comments:
    while (!this.isCaseEnd()) {
      this.parseLine()
    }
    while (!this.isWord('end')) {
      if (this.isWord('otherwise')) {
        statement.otherwiseLine = this.next().line
        this.acceptOperator(':')
        statement.otherwise = this.parseCaseBody()
      } else {
        const { line } = this.token
        const labels = this.parseExpressions()
        this.expectOperator(':')
        statement.branches.push({ labels, body: this.parseCaseBody(), line })
      }
    }
    statement.endLine = this.next().line
    this.expectWord('case')
    this.endLine()
    return statement
  }

  parseCaseBody() {
    const body = []
    if (this.isLineEnd()) {
      this.endLine()
    } else if (this.isWord('if')) {
      body.push(this.parseIf())
    } else {
      const statement = this.parseSimpleStatement()
      statement.trailingComment = this.endLine()
      body.push(statement)
    }
    while (!this.isCaseEnd()) {
      body.push(...this.parseLine())
    }
    return body
  }

  // A case branch ends at the next label, `otherwise` or `end case`:
  isCaseEnd() {
    return this.isWord('end') || this.isWord('otherwise') || this.isLabel()
  }

  // A label is a list of expressions followed by a colon. We try to read one
  // and go back to where we were:
  isLabel() {
    const { index } = this
    try {
      this.parseExpressions()
      return this.isOperator(':')
    } catch {
      return false
    } finally {
      this.index = index
    }
  }

  parseRepeat() {
    const { line } = this.next()
    let statement
    if (this.acceptWord('while')) {
      statement = { type: 'RepeatWhile', condition: this.parseExpression() }
      // Director lets a `then` follow the condition:
      this.acceptWord('then')
    } else {
      this.expectWord('with')
      const variable = this.parseName()
      if (this.acceptWord('in')) {
        statement = { type: 'RepeatIn', variable, list: this.parseExpression() }
      } else {
        this.expectOperator('=')
        const from = this.parseExpression()
        const down = this.acceptWord('down')
        this.expectWord('to')
        const to = this.parseExpression()
        statement = { type: 'RepeatWith', variable, from, to, down }
      }
    }
    statement.line = line
    statement.trailingComment = this.endLine()
    statement.body = this.parseBlock(['end'])
    statement.endLine = this.next().line
    this.expectWord('repeat')
    this.endLine()
    return statement
  }

  parseExpressions() {
    const expressions = [this.parseExpression()]
    while (this.acceptOperator(',')) {
      expressions.push(this.parseExpression())
    }
    return expressions
  }

  parseExpression(level = 0) {
    if (level < binaryOperators.length) {
      let expression = this.parseExpression(level + 1)
      let operator
      while ((operator = this.getOperator(binaryOperators[level]))) {
        const { line } = this.next()
        expression = {
          type: 'Binary',
          operator,
          left: expression,
          right: this.parseExpression(level + 1),
          line
        }
      }
      return expression
    } else {
      return this.parseUnary()
    }
  }

  getOperator(operators) {
    const { type, value } = this.token
    const name =
      type === 'operator'
        ? value
        : type === 'identifier'
          ? value.toLowerCase()
          : null
    return operators.includes(name) ? name : null
  }

  parseUnary() {
    const { line } = this.token
    const operator =
      this.isOperator('-') || this.isOperator('+')
        ? this.token.value
        : this.isWord('not')
          ? 'not'
          : null
    if (operator) {
      this.next()
      return { type: 'Unary', operator, operand: this.parseUnary(), line }
    } else {
      return this.parsePostfix()
    }
  }

  parsePostfix(isListCommand = false) {
    let expression = this.parsePrimary()
    while (true) {
      const { line } = this.token
      if (this.acceptOperator('.')) {
        const name = this.parseName()
        const kind = name.toLowerCase()
        if (chunkKinds.includes(kind) && this.acceptOperator('[')) {
          expression = {
            type: 'Chunk',
            object: expression,
            kind,
            ...this.parseRange(),
            isDotSyntax: true,
            line
          }
        } else if (this.isOperator('(')) {
          const args = this.parseArguments()
          expression = {
            type: 'MethodCall',
            object: expression,
            name,
            args,
            line
          }
        } else {
          expression = { type: 'Property', object: expression, name, line }
        }
      } else if (!isListCommand && this.acceptOperator('[')) {
        expression = {
          type: 'Index',
          object: expression,
          ...this.parseRange(),
          line
        }
      } else {
        return expression
      }
      isListCommand = false
    }
  }

  // `[index]` or `[index..end]`, after its opening bracket:
  parseRange() {
    const index = this.parseExpression()
    const end = this.acceptOperator('..') ? this.parseExpression() : null
    this.expectOperator(']')
    return { index, end }
  }

  parseArguments() {
    this.expectOperator('(')
    const args = []
    if (!this.acceptOperator(')')) {
      do {
        // Director passes empty arguments as void, as in `f(a, )`:
        args.push(
          this.isOperator(',') || this.isOperator(')')
            ? { type: 'Constant', name: 'void', line: this.token.line }
            : this.parseExpression()
        )
      } while (this.acceptOperator(','))
      this.expectOperator(')')
    }
    return args
  }

  parsePrimary() {
    const token = this.next()
    const { type, value, line } = token
    if (type === 'number') {
      return { type: 'Number', value, isFloat: token.isFloat, line }
    } else if (type === 'string') {
      return { type: 'String', value, line }
    } else if (type === 'symbol') {
      return { type: 'Symbol', name: value, line }
    } else if (this.isOperator('(', token)) {
      const expression = this.parseExpression()
      this.expectOperator(')')
      return expression
    } else if (this.isOperator('[', token)) {
      return this.parseList(line)
    } else if (type === 'identifier') {
      const word = value.toLowerCase()
      if (word === 'me') {
        return { type: 'Me', line }
      } else if (constants.includes(word)) {
        return { type: 'Constant', name: word, line }
      } else if (word === 'the') {
        return this.parseThe(line)
      } else if (this.isOperator('(')) {
        return {
          type: 'CallExpression',
          callee: value,
          args: this.parseArguments(),
          line
        }
      } else if (
        referenceFunctions.includes(word) &&
        this.isReferenceArgument()
      ) {
        const args = [this.parsePrimary()]
        // `member x of castLib "c"` passes the cast library on to member():
        if (
          word === 'member' &&
          this.isWord('of') &&
          this.isNextWord('castlib')
        ) {
          this.index += 2
          args.push(this.parsePrimary())
        }
        return { type: 'CallExpression', callee: value, args, line }
      } else if (chunkKinds.includes(word) && this.isReferenceArgument()) {
        return this.parseChunk(word, line)
      } else {
        return { type: 'Identifier', name: value, line }
      }
    } else {
      this.fail(token)
    }
  }

  isReferenceArgument() {
    const { type, value } = this.token
    return (
      type === 'string' ||
      type === 'number' ||
      type === 'identifier' && !keywords.includes(value.toLowerCase())
    )
  }

  // `char 1 to n of s`, the chunks of Lingo before dot syntax:
  parseChunk(kind, line) {
    const index = this.parseChunkIndex()
    const end = this.acceptWord('to') ? this.parseChunkIndex() : null
    this.expectWord('of')
    return {
      type: 'Chunk',
      object: this.parsePostfix(),
      kind,
      index,
      end,
      line
    }
  }

  // A property in a chunk's index leaves the `of` after it to the chunk, as
  // in `char the maxInteger of field f`:
  parseChunkIndex() {
    const { isChunkIndex } = this
    this.isChunkIndex = true
    const index = this.parseExpression()
    this.isChunkIndex = isChunkIndex
    return index
  }

  // Commands whose first argument is a list start like an index, as in
  // `cursor [m1, m2]`, but aren't assigned to:
  isListCommand() {
    const { index } = this
    const next = this.tokens[index + 1]
    let isListCommand = false
    if (this.token.type === 'identifier' && next?.value === '[') {
      try {
        const { type } = this.parsePostfix()
        isListCommand = type === 'Index' && !this.isOperator('=')
      } catch {
        isListCommand = true
      }
      this.index = index
    }
    return isListCommand
  }

  // A tell without `to` takes the lines up to `end tell`:
  isTellBlock() {
    const { index } = this
    this.next()
    this.parseExpression()
    const isLineEnd = this.isLineEnd()
    this.index = index
    return isLineEnd
  }

  parseTellBlock() {
    const { line } = this.next()
    const statement = { type: 'Tell', target: this.parseExpression(), line }
    statement.trailingComment = this.endLine()
    statement.body = this.parseBlock(['end'])
    statement.endLine = this.next().line
    this.expectWord('tell')
    this.endLine()
    return statement
  }

  // `frame f of movie m`, with the frame or the movie left out:
  parseFrameAndMovie(line) {
    let target = null
    let movie = null
    if (goSymbols.some(word => this.isWord(word))) {
      // `go next` is `go #next`:
      target = { type: 'Symbol', name: this.next().value.toLowerCase(), line }
    } else if (!this.isWord('movie')) {
      this.acceptWord('frame')
      target = this.parseExpression()
      if (this.isWord('of') && this.isNextWord('movie')) {
        this.next()
      }
    }
    if (this.acceptWord('movie')) {
      movie = this.parseExpression()
    }
    return { target, movie }
  }

  parseThe(line) {
    // `the last word of s`, as `s.word[s.word.count]` before dot syntax:
    if (this.isWord('last') && chunkKinds.some(kind => this.isNextWord(kind))) {
      this.next()
      const kind = this.parseName().toLowerCase()
      this.expectWord('of')
      return getLastChunk(this.parsePostfix(), kind, line)
    }
    let name = this.parseName()
    let of = null
    // `the long time`, `the abbrev date`:
    const format = timeFormats[name.toLowerCase()]
    if (format && (this.isWord('time') || this.isWord('date'))) {
      name = `${format} ${this.next().value.toLowerCase()}`
    }
    // `case the keyCode of` ends with an `of` of its own:
    const following = this.tokens[this.index + 1]
    if (
      !this.isChunkIndex &&
      this.isWord('of') &&
      !['newline', 'comment'].includes(following.type)
    ) {
      this.next()
      // `the number of members of castLib "x"`:
      if (this.isWord('members') && this.isNextWord('of')) {
        this.index += 2
        name = 'numberOfMembers'
      } else if (
        // `the number of chars of s`, as `s.char.count`:
        chunkKinds.some(kind => this.isWord(`${kind}s`)) &&
        this.isNextWord('of')
      ) {
        const kind = this.next().value.toLowerCase().slice(0, -1)
        this.next()
        return getChunkCount(this.parsePostfix(), kind, line)
      }
      // `the volume of sound 1`, which takes its channel without parens only
      // here, as `sound playFile 1, "x"` is a command:
      of =
        this.isWord('sound') && this.tokens[this.index + 1].type === 'number'
          ? {
              type: 'CallExpression',
              callee: this.next().value,
              args: [this.parsePrimary()],
              line
            }
          : this.parsePostfix()
    }
    return { type: 'The', name, of, line }
  }

  parseList(line) {
    if (this.acceptOperator(']')) {
      return { type: 'List', items: [], line }
    } else if (this.acceptOperator(':')) {
      this.expectOperator(']')
      return { type: 'PropList', entries: [], line }
    } else {
      const first = this.parseExpression()
      if (this.acceptOperator(':')) {
        const entries = [[getKey(first), this.parseExpression()]]
        while (this.acceptOperator(',')) {
          const key = getKey(this.parseExpression())
          this.expectOperator(':')
          entries.push([key, this.parseExpression()])
        }
        this.expectOperator(']')
        return { type: 'PropList', entries, line }
      } else {
        const items = [first]
        while (this.acceptOperator(',')) {
          items.push(this.parseExpression())
        }
        this.expectOperator(']')
        return { type: 'List', items, line }
      }
    }
  }
}

// Bare words as property list keys are symbols, as in `[loc: p]`:
function getKey(node) {
  return node.type === 'Identifier'
    ? { type: 'Symbol', name: node.name, line: node.line }
    : node
}
