import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { parseExpression, parseScript } from '../../src/lingo/parse.js'
import { readTestMovie, testMovieNames } from '../helpers/movies.js'

// Every script of the test movies once, as several share some of them:
const sources = new Set()
for (const key of testMovieNames) {
  for (const { type, source } of new Movie(readTestMovie(key)).members) {
    if (type === 'script') {
      sources.add(source)
    }
  }
}

// Nodes without their positions, to compare shapes:
function strip(node) {
  return Array.isArray(node)
    ? node.map(strip)
    : node && typeof node === 'object'
      ? Object.fromEntries(
          Object.entries(node)
            .filter(
              ([key, value]) => (
                !['line', 'endLine', 'elseLine'].includes(key) &&
                !(key === 'trailingComment' && value === null)
              )
            )
            .map(([key, value]) => [key, strip(value)])
        )
      : node
}

function parseBody(source) {
  return strip(parseScript(`on test me\n${source}\nend`).handlers[0].body)
}

function getKinds(statements) {
  return statements.map(statement =>
    statement.type === 'If'
      ? [
          'If',
          getKinds(statement.then),
          statement.else && getKinds(statement.else)
        ]
      : statement.type
  )
}

const identifier = name => ({ type: 'Identifier', name })
const number = value => ({ type: 'Number', value, isFloat: false })

test('single-line else closes a block if', () => {
  const body = parseBody(
    [
      'if a then',
      '  x = 1',
      '  y = 2',
      'else values = void',
      'z = 3'
    ].join('\n')
  )
  assert.deepEqual(getKinds(body), [
    ['If', ['Assign', 'Assign'], ['Assign']],
    'Assign'
  ])
})

test('blank line ends an if chain', () => {
  const body = parseBody(
    [
      'if a then',
      '  if b then x()',
      '',
      'else',
      '  y()',
      'end if'
    ].join('\n')
  )
  assert.deepEqual(getKinds(body), [['If', [['If', ['Call'], null]], ['Call']]])
  const chain = parseBody('if a then x()\nelse if b then y()\nelse z()')
  assert.deepEqual(getKinds(chain), [
    ['If', ['Call'], [['If', ['Call'], ['Call']]]]
  ])
  const blockElse = parseBody('if a then x()\nelse\n  y()\nend if')
  assert.deepEqual(getKinds(blockElse), [['If', ['Call'], ['Call']]])
})

test('case with several labels and same-line statements', () => {
  const [statement] = parseBody(
    [
      'case subject of',
      '  "prev", "next":',
      '    goNext()',
      '  #shapes: gList.setKind(me.getKind())',
      '  otherwise:',
      '    put [#id: 1]',
      'end case'
    ].join('\n')
  )
  assert.equal(statement.type, 'Case')
  assert.deepEqual(statement.subject, identifier('subject'))
  assert.deepEqual(
    statement.branches.map(({ labels }) => labels),
    [
      [{ type: 'String', value: 'prev' }, { type: 'String', value: 'next' }],
      [{ type: 'Symbol', name: 'shapes' }]
    ]
  )
  assert.deepEqual(getKinds(statement.branches[1].body), ['Call'])
  assert.deepEqual(getKinds(statement.otherwise), ['Put'])
})

test('repeat forms', () => {
  const body = parseBody(
    [
      'repeat with i = 3 to numItems',
      'end repeat',
      'repeat with i = count(l) down to 1',
      '  exit repeat',
      'end repeat',
      'repeat with itm in items',
      'end repeat',
      'repeat while i',
      'end repeat'
    ].join('\n')
  )
  assert.deepEqual(
    body.map(({ type }) => type),
    [
      'RepeatWith', 'RepeatWith', 'RepeatIn', 'RepeatWhile'
    ]
  )
  assert.equal(body[0].down, false)
  assert.equal(body[1].down, true)
  assert.deepEqual(body[1].body, [{ type: 'ExitRepeat' }])
  assert.deepEqual(body[2].list, identifier('items'))
})

test('put and delete chunks', () => {
  const [into, after, deletion] = parseBody(
    [
      'put x into s.char[a..b]',
      'put name & return after mbr',
      'delete aText.char[1 .. n]'
    ].join('\n')
  )
  const chunk = {
    type: 'Chunk',
    object: identifier('s'),
    kind: 'char',
    index: identifier('a'),
    end: identifier('b'),
    isDotSyntax: true
  }
  assert.deepEqual(into, {
    type: 'Put',
    value: identifier('x'),
    position: 'into',
    target: chunk
  })
  assert.equal(after.position, 'after')
  assert.deepEqual(after.value.right, { type: 'Constant', name: 'return' })
  assert.equal(deletion.type, 'Delete')
  assert.deepEqual(deletion.target.index, number(1))
})

test('chunks of the syntax before dots', () => {
  assert.deepEqual(strip(parseExpression('char 1 to n of s')), {
    type: 'Chunk',
    object: identifier('s'),
    kind: 'char',
    index: number(1),
    end: identifier('n')
  })
  assert.deepEqual(strip(parseExpression('word 2 of line 3 of s')).object, {
    type: 'Chunk',
    object: identifier('s'),
    kind: 'line',
    index: number(3),
    end: null
  })
  // The chunk takes the `of` after a property in its index:
  assert.deepEqual(
    strip(parseExpression('char the maxInteger of s')).index,
    { type: 'The', name: 'maxInteger', of: null }
  )
  const [deletion] = parseBody('delete char 1 to n of s')
  assert.equal(deletion.target.type, 'Chunk')
})

test('counts chunks as before dot syntax, which compiles differently', () => {
  const parse = source => strip(parseExpression(source))
  assert.deepEqual(parse('the number of chars of s'), {
    ...parse('s.char.count'),
    isThe: true
  })
  assert.deepEqual(parse('the last word of s'), {
    type: 'Chunk',
    object: identifier('s'),
    kind: 'word',
    index: parse('the number of words of s'),
    end: null,
    isThe: true
  })
})

test('fields without parens', () => {
  assert.deepEqual(strip(parseExpression('field "x"')), {
    type: 'CallExpression',
    callee: 'field',
    args: [{ type: 'String', value: 'x' }]
  })
})

test('go to frames and movies', () => {
  const string = value => ({ type: 'String', value })
  assert.deepEqual(
    parseBody('go frame 5\ngo movie "m"\ngo to frame "a" of movie "m"'),
    [
      { type: 'Go', target: number(5), movie: null },
      { type: 'Go', target: null, movie: string('m') },
      { type: 'Go', target: string('a'), movie: string('m') }
    ]
  )
  // `go next` compiles to a symbol, as `go #next`:
  assert.deepEqual(parseBody('go next\ngo to previous'), [
    { type: 'Go', target: { type: 'Symbol', name: 'next' }, movie: null },
    { type: 'Go', target: { type: 'Symbol', name: 'previous' }, movie: null }
  ])
})

test('plays frames and movies, as go does', () => {
  assert.deepEqual(
    parseBody('play movie "m"\nplay frame 5 of movie "m"\nplay frame 5'),
    parseBody('play 1, "m"\nplay 5, "m"\nplay 5')
  )
})

test('handlers without end, ending at the next handler', () => {
  const { handlers } = parseScript('on a\n  x()\non b\n  y()\nend')
  assert.deepEqual(
    handlers.map(({ name, body }) => [name, body.length]),
    [
      ['a', 1],
      ['b', 1]
    ]
  )
})

test('names lists ending in a comma, or empty', () => {
  const { properties, globals } = parseScript('property a, b,\n\nglobal\n')
  assert.deepEqual([properties, globals], [['a', 'b'], []])
})

test('tells several statements', () => {
  const [tell] = parseBody('tell x\n  a()\n  b()\nend tell')
  assert.deepEqual(
    [tell.type, tell.target.name, tell.body.map(({ type }) => type)],
    ['Tell', 'x', ['Call', 'Call']]
  )
})

test('deletes chunks, and calls a delete handler with anything else', () => {
  assert.equal(parseBody('delete char 1 of x')[0].type, 'Delete')
  assert.deepEqual(parseBody('delete me'), parseBody('delete(me)'))
  assert.deepEqual(parseBody('delete me')[0], {
    type: 'Command',
    name: 'delete',
    args: [{ type: 'Me' }]
  })
})

test('set as assignment', () => {
  assert.deepEqual(
    parseBody('set the itemDelimiter to "."\nset x = 1'),
    parseBody('the itemDelimiter = "."\nx = 1')
  )
})

test('put several values', () => {
  assert.deepEqual(parseBody('put a, b'), [
    {
      type: 'Call',
      expression: {
        type: 'CallExpression',
        callee: 'put',
        args: [identifier('a'), identifier('b')]
      }
    }
  ])
})

test('ignores what follows the name after end', () => {
  const { handlers } = parseScript(
    'on beginSprite me\n  x = 1\nend beginSprite me\non b\nend'
  )
  assert.deepEqual(
    handlers.map(({ name }) => name),
    ['beginSprite', 'b']
  )
})

test('commands without parens', () => {
  const body = parseBody(
    [
      'cursor -1',
      'cursor [m1, m2]',
      'sort locZSort',
      'updateStage',
      'alert "hello"'
    ].join('\n')
  )
  assert.deepEqual(body[0], {
    type: 'Command',
    name: 'cursor',
    args: [{ type: 'Unary', operator: '-', operand: number(1) }]
  })
  assert.deepEqual(body[1].args[0].type, 'List')
  assert.deepEqual(body[2].args, [identifier('locZSort')])
  assert.deepEqual(body[3], { type: 'Command', name: 'updateStage', args: [] })
  assert.equal(body[4].args[0].value, 'hello')
})

test('commands whose first argument is a list', () => {
  const [statement] = parseBody('enable [a, b], false')
  assert.equal(statement.type, 'Command')
  assert.equal(statement.name, 'enable')
  assert.deepEqual(
    statement.args.map(({ type }) => type),
    ['List', 'Constant']
  )
})

test('ifs on the line of a case label', () => {
  const [statement] = parseBody('case x of\n  1: if y then z()\nend case')
  assert.equal(statement.branches[0].body[0].type, 'If')
})

test('end ifs that close nothing', () => {
  const body = parseBody('if x then y()\nend if\nz()')
  assert.deepEqual(
    body.map(({ type }) => type),
    ['If', 'Call']
  )
})

test('handlers ending with the script, without end', () => {
  const { handlers } = parseScript('on a\n  x()\n')
  assert.equal(handlers[0].body.length, 1)
})

test('NUL characters as spaces', () => {
  const { handlers } = parseScript('on a\n  x()\nend\0\non b\nend')
  assert.equal(handlers.length, 2)
})

test('then after repeat while', () => {
  const [statement] = parseBody('repeat while x then\n  y()\nend repeat')
  assert.equal(statement.type, 'RepeatWhile')
})

test('passes empty arguments as void', () => {
  // Vectorama's colour chooser sends Lingo whose last argument Flash left
  // empty, which Director ran:
  const [statement] = parseBody('gColorChooser.setObjectColor(color, )')
  assert.deepEqual(statement.expression.args, [
    identifier('color'),
    { type: 'Constant', name: 'void' }
  ])
})

test('assignment of a comparison', () => {
  const [statement] = parseBody('isDone = count = 0 and index = 0')
  assert.equal(statement.type, 'Assign')
  assert.deepEqual(statement.target, identifier('isDone'))
  assert.equal(statement.value.operator, 'and')
  assert.equal(statement.value.left.operator, '=')
})

test('precedence', () => {
  const expression = strip(parseExpression('a & b + c * -d = e'))
  assert.equal(expression.operator, '=')
  assert.equal(expression.left.operator, '&')
  assert.equal(expression.left.right.operator, '+')
  assert.equal(expression.left.right.right.operator, '*')
  assert.equal(expression.left.right.right.right.type, 'Unary')
  const not = strip(parseExpression('not voidP(x) and y'))
  assert.equal(not.operator, 'and')
  assert.equal(not.left.operator, 'not')
})

test('the forms', () => {
  assert.deepEqual(strip(parseExpression('(the stage).drawRect')), {
    type: 'Property',
    object: { type: 'The', name: 'stage', of: null },
    name: 'drawRect'
  })
  assert.deepEqual(
    strip(parseExpression('the number of members of castLib "extras"')),
    {
      type: 'The',
      name: 'numberOfMembers',
      of: {
        type: 'CallExpression',
        callee: 'castLib',
        args: [{ type: 'String', value: 'extras' }]
      }
    }
  )
  assert.equal(
    strip(parseExpression('the number of member aName <> -1')).operator,
    '<>'
  )
})

test('members of cast libraries', () => {
  // Director passes the cast library's name or number on to member():
  assert.deepEqual(
    strip(parseExpression('the number of member x of castLib "c"')),
    strip(parseExpression('the number of member(x, "c")'))
  )
})

test('property lists with bare words as keys', () => {
  assert.deepEqual(
    strip(parseExpression('[loc: 1, "a": 2]')),
    strip(parseExpression('[#loc: 1, "a": 2]'))
  )
})

test('the properties of sounds', () => {
  assert.deepEqual(
    strip(parseExpression('the volume of sound 1')),
    strip(parseExpression('the volume of sound(1)'))
  )
})

test('times and dates', () => {
  assert.deepEqual(strip(parseExpression('the long time & the abbrev date')), {
    type: 'Binary',
    operator: '&',
    left: { type: 'The', name: 'long time', of: null },
    right: { type: 'The', name: 'abbr date', of: null }
  })
})

test('script references', () => {
  assert.deepEqual(strip(parseExpression('new(script "x", a)')), {
    type: 'CallExpression',
    callee: 'new',
    args: [
      {
        type: 'CallExpression',
        callee: 'script',
        args: [{ type: 'String', value: 'x' }]
      },
      identifier('a')
    ]
  })
  assert.equal(
    strip(parseExpression('new (xtra "multiuser")')).args[0].callee,
    'xtra'
  )
})

test('tell', () => {
  const [statement] = parseBody('tell me.pButtons to sprite(2).member = mbr')
  assert.equal(statement.type, 'Tell')
  assert.deepEqual(statement.target, {
    type: 'Property',
    object: { type: 'Me' },
    name: 'pButtons'
  })
  assert.deepEqual(getKinds(statement.body), ['Assign'])
})

test('lists and property lists', () => {
  assert.deepEqual(strip(parseExpression('[#a: 1, "b": [], c: [:]]')), {
    type: 'PropList',
    entries: [
      [{ type: 'Symbol', name: 'a' }, number(1)],
      [{ type: 'String', value: 'b' }, { type: 'List', items: [] }],
      [{ type: 'Symbol', name: 'c' }, { type: 'PropList', entries: [] }]
    ]
  })
})

test('keeps comments', () => {
  const script = parseScript(
    [
      '-- about',
      'global gA',
      'on test me -- the test',
      '  -- first',
      '  x = 1 -- one',
      'end'
    ].join('\n')
  )
  assert.deepEqual(script.comments, [{ text: ' about', line: 1 }])
  const [handler] = script.handlers
  assert.equal(handler.trailingComment, ' the test')
  assert.deepEqual(strip(handler.body), [
    { type: 'Comment', text: ' first' },
    {
      type: 'Assign',
      target: identifier('x'),
      value: number(1),
      trailingComment: ' one'
    }
  ])
})

test('parses every script', () => {
  let handlers = 0
  for (const source of sources) {
    handlers += parseScript(source).handlers.length
  }
  assert.equal(sources.size, 22)
  assert.equal(handlers, 54)
})

test('nests else like Director indents it', () => {
  // Director stores its own indentation, so every else line is indented like
  // the if it belongs to:
  let count = 0
  for (const source of sources) {
    const lines = source.split('\n')
    const getIndent = line => lines[line - 1].match(/^\s*/)[0].length
    const elseLines = []
    const visit = node => {
      if (Array.isArray(node)) {
        node.forEach(visit)
      } else if (node && typeof node === 'object') {
        if (node.type === 'If' && node.else) {
          elseLines.push(node.elseLine)
          assert.equal(
            getIndent(node.elseLine),
            getIndent(node.line),
            lines[node.elseLine - 1]
          )
        }
        Object.values(node).forEach(visit)
      }
    }
    visit(parseScript(source))
    const expected = lines
      .map((line, index) => (/^\s*else\b/i.test(line) ? index + 1 : null))
      .filter(Boolean)
    assert.deepEqual(
      elseLines.sort((a, b) => a - b),
      expected
    )
    count += expected.length
  }
  assert.ok(count >= 3)
})
