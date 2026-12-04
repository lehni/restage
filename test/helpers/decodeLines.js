// The Lingo line (1-based) of each generated line, from a map with one
// segment per line:
export function decodeLines(mappings) {
  const digits =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let sourceLine = 0
  return mappings.split(';').map(segment => {
    if (segment) {
      const values = []
      let value = 0
      let shift = 0
      for (const char of segment) {
        const digit = digits.indexOf(char)
        value += (digit & 31) << shift
        if (digit & 32) {
          shift += 5
        } else {
          values.push(value & 1 ? -(value >> 1) : value >> 1)
          value = 0
          shift = 0
        }
      }
      sourceLine += values[2]
      return sourceLine + 1
    } else {
      return null
    }
  })
}
