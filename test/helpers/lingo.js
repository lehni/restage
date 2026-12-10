// What the compiler doesn't keep: positions, comments, the case of names,
// constants as such, and the choice between forms that compile the same:
const constants = {
  true: { type: 'Number', value: 1, isFloat: false },
  false: { type: 'Number', value: 0, isFloat: false },
  empty: { type: 'String', value: '' },
  quote: { type: 'String', value: '"' },
  return: { type: 'String', value: '\r' },
  enter: { type: 'String', value: '\x03' },
  tab: { type: 'String', value: '\t' },
  space: { type: 'String', value: ' ' }
}
const nameKeys = ['name', 'callee', 'variable']
const ignoredKeys = [
  'line',
  'endLine',
  'elseLine',
  'otherwiseLine',
  'trailingComment',
  'comments',
  'globals'
]

export function normalize(node) {
  if (Array.isArray(node)) {
    return node
      .filter(item => !['Global', 'Comment'].includes(item?.type))
      .map(normalize)
  } else if (node && typeof node === 'object') {
    if (node.type === 'Constant' && node.name in constants) {
      return constants[node.name]
    } else if (
      node.type === 'The' &&
      node.of?.type === 'CallExpression' &&
      node.of.callee.toLowerCase() === 'castlib'
    ) {
      // `the number of castLib c` is `castLib(c).number`:
      return normalize({ type: 'Property', object: node.of, name: node.name })
    } else if (node.type === 'Unary' && node.operator === '+') {
      return normalize(node.operand)
    } else if (
      node.type === 'Unary' &&
      node.operator === '-' &&
      node.operand.type === 'Number'
    ) {
      return normalize({ ...node.operand, value: -node.operand.value })
    } else if (node.type === 'Go' && !node.target) {
      // A movie without a frame starts at its first:
      return normalize({
        ...node,
        target: { type: 'Number', value: 1, isFloat: false }
      })
    } else if (node.type === 'Command') {
      return normalize({
        type: 'Call',
        expression: {
          type: 'CallExpression',
          callee: node.name,
          args: node.args
        }
      })
    } else if (
      node.type === 'Put' &&
      node.position === 'into' &&
      node.target.type === 'Identifier'
    ) {
      return normalize({
        type: 'Assign',
        target: node.target,
        value: node.value
      })
    } else if (
      node.type === 'MethodCall' &&
      node.name.toLowerCase() === 'getat' &&
      node.args.length === 1
    ) {
      return normalize({
        type: 'Index',
        object: node.object,
        index: node.args[0],
        end: null
      })
    }
    return Object.fromEntries(
      Object.entries(node)
        .filter(([key]) => !ignoredKeys.includes(key))
        .map(([key, value]) => [
          key,
          nameKeys.includes(key) && typeof value === 'string'
            ? value.toLowerCase()
            : key === 'params'
              ? value.map(name => name.toLowerCase())
              : key === 'else'
                ? normalize(value)?.length
                  ? normalize(value)
                  : null
                : normalize(value)
        ])
    )
  } else {
    return node
  }
}
