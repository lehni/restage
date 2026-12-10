// Write embedded fonts as OpenType with PostScript outlines (CFF), which keep
// the cubic curves of their PFR1 glyphs, so browsers can load them with
// FontFace and draw and measure text in them as any font.

// Write a font as readFont() returns it, its glyphs by character code. Codes
// become Unicode code points as they are, Latin-1 as text reads them:
export function writeFont(
  { unitsPerEm, ascent, descent, lineGap, glyphs },
  name
) {
  const codes = [...glyphs.keys()]
    .filter(code => code > 0 && code < 0xffff)
    .sort((a, b) => a - b)
  // Glyph 0 is .notdef, the font's glyph for code 0 when it has one:
  const list = [
    glyphs.get(0) ?? { width: 0, commands: [] },
    ...codes.map(code => glyphs.get(code))
  ].map(({ width, commands }) => ({
    width: Math.round(width),
    commands,
    box: getBox(commands)
  }))
  const box = list.reduce(
    ([xMin, yMin, xMax, yMax], { box: [left, bottom, right, top] }) => [
      Math.min(xMin, left),
      Math.min(yMin, bottom),
      Math.max(xMax, right),
      Math.max(yMax, top)
    ],
    [0, 0, 0, 0]
  )
  const family = name.replace(/ \*$/, '')
  const postscriptName = family.replace(/[^\w-]/g, '') || 'Font'
  const count = list.length
  const widths = list.map(({ width }) => width)
  return writeTables({
    'CFF ': writeCff(list, box, unitsPerEm, postscriptName),
    'OS/2': write(writer => {
      writer.write(2, 4, Math.round(sum(widths) / count), 400, 5, 0)
      writer.write(2, ...Array(10).fill(0), 0)
      writer.write(1, ...Array(10).fill(0))
      writer.write(4, 0, 0, 0, 0)
      writer.write(1, ...[...'    '].map(char => char.charCodeAt(0)))
      writer.write(2, 0x40, codes[0] ?? 0, codes.at(-1) ?? 0)
      // Windows adds the line gap below the text, as Director draws it:
      writer.write(2, ascent, -descent, lineGap, ascent, descent)
      writer.write(4, 1, 0)
      writer.write(2, 0, 0, 0, 32, 0)
    }),
    'cmap': writeCmap(codes),
    'head': write(writer => {
      writer.write(4, 0x00010000, 0x00010000, 0, 0x5f0f3cf5)
      writer.write(2, 1, unitsPerEm)
      writer.write(4, 0, 0, 0, 0)
      writer.write(2, ...box, 0, 8, 2, 0, 0)
    }),
    'hhea': write(writer => {
      writer.write(4, 0x00010000)
      writer.write(2, ascent, -descent, lineGap, Math.max(...widths))
      writer.write(2, box[0], 0, box[2], 1, 0, 0, 0, 0, 0, 0, 0, count)
    }),
    'hmtx': write(writer => {
      for (const { width, box } of list) {
        writer.write(2, width, box[0])
      }
    }),
    'maxp': write(writer => {
      writer.write(4, 0x00005000)
      writer.write(2, count)
    }),
    'name': writeNames([
      [1, family],
      [2, 'Regular'],
      [3, postscriptName],
      [4, family],
      [6, postscriptName]
    ]),
    'post': write(writer => {
      writer.write(4, 0x00030000, 0)
      writer.write(2, 0, 0)
      writer.write(4, 0, 0, 0, 0, 0)
    })
  })
}

// The table directory, tables sorted by tag and padded to 4 bytes, and the
// checksum adjustment in the head table:
function writeTables(tables) {
  const tags = Object.keys(tables).sort()
  const count = tags.length
  const searchRange = 2 ** Math.floor(Math.log2(count)) * 16
  let offset = 12 + count * 16
  const directory = write(writer => {
    writer.write(4, 0x4f54544f)
    writer.write(2, count, searchRange, Math.log2(searchRange / 16))
    writer.write(2, count * 16 - searchRange)
    for (const tag of tags) {
      const table = tables[tag]
      writer.write(1, ...[...tag].map(char => char.charCodeAt(0)))
      writer.write(4, getChecksum(table), offset, table.length)
      offset += pad(table.length)
    }
  })
  const bytes = new Uint8Array(offset)
  const offsets = {}
  bytes.set(directory)
  offset = directory.length
  for (const tag of tags) {
    bytes.set(tables[tag], offset)
    offsets[tag] = offset
    offset += pad(tables[tag].length)
  }
  // Fill in head's adjustment once the whole font is there:
  const adjustment = (0xb1b0afba - getChecksum(bytes) + 2 ** 32) % 2 ** 32
  new DataView(bytes.buffer).setUint32(offsets.head + 8, adjustment)
  return bytes
}

// The Compact Font Format: a header, then the INDEXes of the name, the top
// DICT, strings and global subroutines, then the charset, the glyphs'
// charstrings and the private DICT, which the top DICT points to:
function writeCff(list, box, unitsPerEm, postscriptName) {
  const names = list.slice(1).map((glyph, i) => `glyph${i + 1}`)
  const charset = write(writer => {
    writer.write(1, 0)
    writer.write(2, ...names.map((name, i) => standardStringCount + i))
  })
  const charStrings = writeIndex(
    list.map(({ commands }) => writeCharString(commands))
  )
  // nominalWidthX 0, as hmtx holds the widths:
  const privateDict = Uint8Array.of(139, 21)
  const writeTopDict = offset => {
    const charStringsOffset = offset + charset.length
    const privateOffset = charStringsOffset + charStrings.length
    const scale = 1 / unitsPerEm
    return writeIndex([
      Uint8Array.of(
        ...(
          unitsPerEm !== 1000
            ? [...[scale, 0, 0, scale, 0, 0].flatMap(encodeReal), 12, 7]
            : []
        ),
        ...box.flatMap(value => encodeInteger(Math.round(value))),
        5,
        ...encodeOffset(offset),
        15,
        ...encodeOffset(charStringsOffset),
        17,
        ...encodeOffset(privateDict.length),
        ...encodeOffset(privateOffset),
        18
      )
    ])
  }
  const header = Uint8Array.of(1, 0, 4, 4)
  const nameIndex = writeIndex([encodeLatin1(postscriptName)])
  const stringIndex = writeIndex(names.map(encodeLatin1))
  const globalSubrIndex = writeIndex([])
  // The top DICT writes offsets in 5 bytes, so its size doesn't depend on them:
  const start = (
    header.length +
    nameIndex.length +
    writeTopDict(0).length +
    stringIndex.length +
    globalSubrIndex.length
  )
  return concat([
    header,
    nameIndex,
    writeTopDict(start),
    stringIndex,
    globalSubrIndex,
    charset,
    charStrings,
    privateDict
  ])
}

// Type 2 charstrings move relatively, from the end of the last command:
function writeCharString(commands) {
  const bytes = []
  let x = 0
  let y = 0
  for (const [type, ...values] of commands) {
    for (let i = 0; i < values.length; i += 2) {
      bytes.push(
        ...encodeNumber(values[i] - x),
        ...encodeNumber(values[i + 1] - y)
      )
      x = values[i]
      y = values[i + 1]
    }
    // rmoveto, rlineto, rrcurveto:
    bytes.push(type === 'M' ? 21 : type === 'L' ? 5 : 8)
  }
  bytes.push(14) // endchar
  return Uint8Array.from(bytes)
}

// An INDEX: count, offset size, 1-based offsets, data:
function writeIndex(items) {
  return items.length > 0
    ? write(writer => {
        const offsets = [1]
        for (const item of items) {
          offsets.push(offsets.at(-1) + item.length)
        }
        const offsetSize = Math.ceil(Math.log2(offsets.at(-1) + 1) / 8)
        writer.write(2, items.length)
        writer.write(1, offsetSize)
        writer.write(offsetSize, ...offsets)
        for (const item of items) {
          writer.write(1, ...item)
        }
      })
    : Uint8Array.of(0, 0)
}

// Format 4, a segment per character, then the final one:
function writeCmap(codes) {
  const ends = [...codes, 0xffff]
  const count = ends.length
  const searchRange = 2 ** Math.floor(Math.log2(count)) * 2
  return write(writer => {
    writer.write(2, 0, 1, 3, 1)
    writer.write(4, 12)
    writer.write(2, 4, 16 + count * 8, 0)
    writer.write(2, count * 2, searchRange, Math.log2(searchRange / 2))
    writer.write(2, count * 2 - searchRange)
    writer.write(2, ...ends, 0, ...ends)
    writer.write(
      2,
      ...codes.map((code, i) => (i + 1 - code + 0x10000) % 0x10000),
      1
    )
    writer.write(2, ...ends.map(() => 0))
  })
}

// Names for Windows, in UTF-16:
function writeNames(names) {
  const strings = names.map(([, value]) =>
    Uint8Array.from([...value].flatMap(char => [0, char.charCodeAt(0)]))
  )
  return write(writer => {
    writer.write(2, 0, names.length, 6 + names.length * 12)
    let offset = 0
    names.forEach(([id], i) => {
      writer.write(2, 3, 1, 0x409, id, strings[i].length, offset)
      offset += strings[i].length
    })
    for (const string of strings) {
      writer.write(1, ...string)
    }
  })
}

// Charstring numbers: integers in 1, 2 or 3 bytes, others in 16.16:
function encodeNumber(value) {
  return Number.isInteger(value) && Math.abs(value) <= 32767
    ? encodeInteger(value, 28)
    : [255, ...write(writer => writer.write(4, Math.round(value * 65536)))]
}

// DICT and charstring integers share their short forms. The longest is
// operator 28 with 16 bits in both, or 29 with 32 bits in DICTs:
function encodeInteger(value, operator = 28) {
  return value >= -107 && value <= 107
    ? [value + 139]
    : value >= 108 && value <= 1131
      ? [((value - 108) >> 8) + 247, (value - 108) & 0xff]
      : value >= -1131 && value <= -108
        ? [((-value - 108) >> 8) + 251, (-value - 108) & 0xff]
        : operator === 28 && Math.abs(value) <= 32767
          ? [28, (value >> 8) & 0xff, value & 0xff]
          : encodeOffset(value)
}

function encodeOffset(value) {
  return [29, ...write(writer => writer.write(4, value))]
}

// DICT reals, in nibbles: digits, point 0xa, E 0xb, E- 0xc, minus 0xe, end 0xf:
function encodeReal(value) {
  const nibbles = [
    ...String(value)
      .replace('e-', 'c')
      .replace(/e\+?/, 'b')
  ].map(char => realNibbles[char] ?? +char)
  nibbles.push(0xf)
  if (nibbles.length % 2) {
    nibbles.push(0xf)
  }
  return [
    30,
    ...nibbles.flatMap((nibble, i) =>
      i % 2 ? [] : [(nibble << 4) | nibbles[i + 1]]
    )
  ]
}

function encodeLatin1(string) {
  return Uint8Array.from(string, char => char.charCodeAt(0))
}

// The box of a glyph's points, control points included, in whole units:
function getBox(commands) {
  const values = commands.flatMap(([, ...values]) => values)
  const xs = values.filter((value, i) => i % 2 === 0)
  const ys = values.filter((value, i) => i % 2 === 1)
  return xs.length > 0
    ? [
        Math.floor(Math.min(...xs)),
        Math.floor(Math.min(...ys)),
        Math.ceil(Math.max(...xs)),
        Math.ceil(Math.max(...ys))
      ]
    : [0, 0, 0, 0]
}

function getChecksum(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  let checksum = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const word =
      i + 4 <= bytes.length
        ? view.getUint32(i)
        : [0, 1, 2, 3].reduce((word, j) => word * 256 + (bytes[i + j] ?? 0), 0)
    checksum = (checksum + word) % 2 ** 32
  }
  return checksum
}

function pad(length) {
  return (length + 3) & ~3
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0)
}

// Collect big-endian values of a byte size each, negative ones in two's
// complement:
function write(callback) {
  const bytes = []
  callback({
    write(size, ...values) {
      for (const value of values) {
        const unsigned = value < 0 ? value + 2 ** (size * 8) : value
        for (let i = size - 1; i >= 0; i--) {
          bytes.push(Math.floor(unsigned / 2 ** (i * 8)) & 0xff)
        }
      }
    }
  })
  return Uint8Array.from(bytes)
}

function concat(arrays) {
  const result = new Uint8Array(
    arrays.reduce((length, array) => length + array.length, 0)
  )
  let offset = 0
  for (const array of arrays) {
    result.set(array, offset)
    offset += array.length
  }
  return result
}

// The CFF standard strings, after which a font's own strings get their ids:
const standardStringCount = 391

const realNibbles = { '.': 0xa, 'b': 0xb, 'c': 0xc, '-': 0xe }
