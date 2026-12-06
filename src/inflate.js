// Inflate zlib data, as SWF bitmaps and Shockwave's compressed movies keep
// them: a two-byte header, deflate blocks (RFC 1951), then a checksum that
// isn't checked. Synchronous, as the readers that need it are.

// The base lengths and distances of the codes past the literals, and how many
// extra bits each reads:
const lengthBases = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258
]
const lengthBits = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0
]
const distanceBases = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
  769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
]
const distanceBits = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13
]
// The order in which dynamic blocks give the lengths of their code lengths:
const codeLengthOrder = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15
]

export function inflate(bytes) {
  let output = new Uint8Array(Math.max(bytes.length * 4, 1024))
  let length = 0
  let offset = 2
  let bitBuffer = 0
  let bitCount = 0

  const readBits = count => {
    while (bitCount < count) {
      bitBuffer |= bytes[offset++] << bitCount
      bitCount += 8
    }
    const value = bitBuffer & ((1 << count) - 1)
    bitBuffer >>>= count
    bitCount -= count
    return value
  }
  // Huffman codes are read bit by bit, as counts of codes per length and their
  // symbols in code order:
  const createCode = lengths => {
    const counts = new Uint16Array(16)
    for (const length of lengths) {
      counts[length]++
    }
    counts[0] = 0
    const offsets = new Uint16Array(16)
    for (let i = 1; i < 16; i++) {
      offsets[i] = offsets[i - 1] + counts[i - 1]
    }
    const symbols = new Uint16Array(lengths.length)
    lengths.forEach((length, symbol) => {
      if (length) {
        symbols[offsets[length]++] = symbol
      }
    })
    return { counts, symbols }
  }
  const readSymbol = ({ counts, symbols }) => {
    let code = 0
    let first = 0
    let index = 0
    for (let length = 1; length < 16; length++) {
      code |= readBits(1)
      const count = counts[length]
      if (code - first < count) {
        return symbols[index + code - first]
      }
      index += count
      first = (first + count) << 1
      code <<= 1
    }
    throw new Error('Invalid deflate code.')
  }
  const reserve = count => {
    if (length + count > output.length) {
      const grown = new Uint8Array(Math.max(output.length * 2, length + count))
      grown.set(output)
      output = grown
    }
  }

  const fixedCodes = [
    createCode(
      Array.from({ length: 288 }, (_, symbol) =>
        symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8
      )
    ),
    createCode(new Array(30).fill(5))
  ]
  let isLast = false
  while (!isLast) {
    isLast = readBits(1) === 1
    const type = readBits(2)
    if (type === 0) {
      // Stored blocks start at a byte, with their length and its complement:
      bitBuffer = 0
      bitCount = 0
      const count = bytes[offset] | (bytes[offset + 1] << 8)
      offset += 4
      reserve(count)
      output.set(bytes.subarray(offset, offset + count), length)
      length += count
      offset += count
    } else if (type === 1 || type === 2) {
      let literals
      let distances
      if (type === 1) {
        ;[literals, distances] = fixedCodes
      } else {
        const literalCount = readBits(5) + 257
        const distanceCount = readBits(5) + 1
        const codeLengthCount = readBits(4) + 4
        const codeLengths = new Array(19).fill(0)
        for (let i = 0; i < codeLengthCount; i++) {
          codeLengths[codeLengthOrder[i]] = readBits(3)
        }
        const codeLengthCode = createCode(codeLengths)
        const lengths = []
        while (lengths.length < literalCount + distanceCount) {
          const symbol = readSymbol(codeLengthCode)
          if (symbol < 16) {
            lengths.push(symbol)
          } else if (symbol === 16) {
            lengths.push(...new Array(readBits(2) + 3).fill(lengths.at(-1)))
          } else {
            const count = symbol === 17 ? readBits(3) + 3 : readBits(7) + 11
            lengths.push(...new Array(count).fill(0))
          }
        }
        literals = createCode(lengths.slice(0, literalCount))
        distances = createCode(lengths.slice(literalCount))
      }
      for (;;) {
        const symbol = readSymbol(literals)
        if (symbol < 256) {
          reserve(1)
          output[length++] = symbol
        } else if (symbol === 256) {
          break
        } else {
          const index = symbol - 257
          const count = lengthBases[index] + readBits(lengthBits[index])
          const code = readSymbol(distances)
          const distance = distanceBases[code] + readBits(distanceBits[code])
          reserve(count)
          // Copies may overlap what they write, so they go byte by byte:
          for (let i = 0; i < count; i++) {
            output[length] = output[length - distance]
            length++
          }
        }
      }
    } else {
      throw new Error('Invalid deflate block type.')
    }
  }
  return output.slice(0, length)
}

// Deflate data into zlib with the web's own CompressionStream, so this runs in
// browsers and in Node:
export async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(
    new CompressionStream('deflate')
  )
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
