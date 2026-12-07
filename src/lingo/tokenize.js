// Lingo's tokens, in the order we try them. Longer operators come first, so
// that `..` isn't read as two `.`, nor `<>` as `<` and `>`:
const patterns = [
  // A continuation joins the next line, with `¬` or `\` at the end of a
  // line:
  ['continuation', /[¬\\][ \t]*(\r\n|\r|\n)/y],
  ['newline', /\r\n|\r|\n/y],
  // Director reads NUL characters as spaces, as some scripts end in them:
  ['space', /[ \t\0]+/y],
  ['comment', /--(.*)/y],
  // Numbers may start with their point and end in an exponent:
  ['number', /(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?/iy],
  // Strings continue on the next line the same way:
  ['string', /"((?:[^"\r\n]|[¬\\][ \t]*(?:\r\n|\r|\n))*)"/y],
  ['symbol', /#[ \t]*([\p{L}\p{N}_]+)/uy],
  ['identifier', /[\p{L}_][\p{L}\p{N}_]*/uy],
  ['operator', /\.\.|&&|<>|<=|>=|[-+*/&=<>()[\],:.]/y]
]

export function tokenize(source) {
  const tokens = []
  let line = 1
  let lineStart = 0
  let index = 0
  while (index < source.length) {
    const [type, match] = matchToken(source, index)
    if (!match) {
      throw new SyntaxError(
        `Invalid Lingo at line ${line}: '${source.slice(index, index + 20)}'.`
      )
    }
    if (type !== 'space' && type !== 'continuation') {
      tokens.push({
        type,
        value: getValue(type, match),
        line,
        column: index - lineStart + 1,
        ...(type === 'number' && { isFloat: /[.e]/i.test(match[0]) })
      })
    }
    const start = index
    index += match[0].length
    for (const { index: breakIndex, 0: lineBreak } of match[0].matchAll(
      /\r\n|\r|\n/g
    )) {
      line++
      lineStart = start + breakIndex + lineBreak.length
    }
  }
  tokens.push({ type: 'end', value: null, line, column: index - lineStart + 1 })
  return tokens
}

function matchToken(source, index) {
  for (const [type, pattern] of patterns) {
    pattern.lastIndex = index
    const match = pattern.exec(source)
    if (match) {
      return [type, match]
    }
  }
  return [null, null]
}

function getValue(type, match) {
  return type === 'number'
    ? Number(match[0])
    : type === 'string'
      ? match[1].replace(/[¬\\][ \t]*(\r\n|\r|\n)/g, '')
      : type === 'comment' || type === 'symbol'
        ? match[1]
        : type === 'newline'
          ? null
          : match[0]
}
