// Director's list chunks, used by the cast list and the member info blocks:
// at `start`, u16 item count, u32 offsets[count], u32 data length, data.
export function readListItems(bytes, start) {
  const view = getView(bytes)
  const count = view.getUint16(start)
  const dataStart = start + 2 + count * 4 + 4
  const dataLength = view.getUint32(dataStart - 4)
  return Array.from({ length: count }, (_, i) => {
    const from = view.getUint32(start + 2 + i * 4)
    const to =
      i + 1 < count
        ? view.getUint32(start + 2 + (i + 1) * 4)
        : dataLength
    return bytes.subarray(dataStart + from, dataStart + to)
  })
}

// Write a list chunk as readListItems() reads it, after the bytes before it:
export function writeListItems(header, items) {
  const table = new Uint8Array(2 + items.length * 4 + 4)
  const view = getView(table)
  view.setUint16(0, items.length)
  let offset = 0
  items.forEach((item, i) => {
    view.setUint32(2 + i * 4, offset)
    offset += item.length
  })
  view.setUint32(2 + items.length * 4, offset)
  return concat([header, table, ...items])
}

export function readPascalString(bytes) {
  return bytes?.length ? readText(bytes.subarray(1, 1 + bytes[0])) : ''
}

// Director stores text in MacRoman, also in movies saved on Windows (whose
// config says platform 2). A movie written on Windows may hold Windows-1252,
// but the corpus has none to check against:
export function readText(bytes) {
  return bytes ? new TextDecoder('macintosh').decode(bytes) : ''
}

// A replacement stands in for the characters MacRoman lacks, if given:
export function writeText(text, replacement) {
  return Uint8Array.from(text, char => {
    const code = macRoman.indexOf(char)
    if (code !== -1) {
      return code
    } else if (replacement) {
      return macRoman.indexOf(replacement)
    } else {
      throw new Error(`Unable to encode '${char}' in MacRoman.`)
    }
  })
}

export function readRect(view, offset) {
  // Director stores rects as top, left, bottom, right:
  const top = view.getInt16(offset)
  const left = view.getInt16(offset + 2)
  const bottom = view.getInt16(offset + 4)
  const right = view.getInt16(offset + 6)
  return [left, top, right, bottom]
}

export function getView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
}

// Flash 5 keeps text in Windows Latin-1 on every platform, where Director on
// the Mac reads and writes the same bytes as MacRoman:
export function convertFlashText(text) {
  return convertText(text, windowsLatin, macRoman)
}

export function convertDirectorText(text) {
  return convertText(text, macRoman, windowsLatin)
}

// The characters of MacRoman and Windows Latin-1, by their codes:
const macRoman = readText(Uint8Array.from({ length: 256 }, (_, code) => code))
const windowsLatin = new TextDecoder('windows-1252').decode(
  Uint8Array.from({ length: 256 }, (_, code) => code)
)

// Characters without a code in the other character set stay as they are:
function convertText(text, from, to) {
  return Array.from(text, char => to[from.indexOf(char)] ?? char).join('')
}

export function concat(arrays) {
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
