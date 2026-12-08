// Read GIFs back, to test what Restage writes: the first image's palette and
// the palette indexes of its pixels, unpacked from LZW:
export function decodeGif(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint16(6, true)
  const height = view.getUint16(8, true)
  const tableSize = 2 << (bytes[10] & 7)
  const palette = bytes.subarray(13, 13 + tableSize * 3)
  // Skip the image descriptor:
  let position = 13 + tableSize * 3 + 10
  const minCodeSize = bytes[position++]
  const data = []
  while (bytes[position]) {
    const length = bytes[position++]
    data.push(...bytes.subarray(position, position + length))
    position += length
  }
  const clearCode = 1 << minCodeSize
  const endCode = clearCode + 1
  let codeSize
  let entries
  let previous
  const reset = () => {
    codeSize = minCodeSize + 1
    entries = Array.from({ length: clearCode + 2 }, (_, index) => [index])
    previous = null
  }
  reset()
  let bit = 0
  const readCode = () => {
    let code = 0
    for (let index = 0; index < codeSize; index++, bit++) {
      code |= ((data[bit >> 3] >> (bit & 7)) & 1) << index
    }
    return code
  }
  const indexes = []
  for (let code = readCode(); code !== endCode; code = readCode()) {
    if (code === clearCode) {
      reset()
    } else {
      const entry =
        code < entries.length ? entries[code] : [...previous, previous[0]]
      indexes.push(...entry)
      if (previous) {
        entries.push([...previous, entry[0]])
      }
      previous = entry
      if (entries.length === 1 << codeSize && codeSize < 12) {
        codeSize++
      }
    }
  }
  return { width, height, palette, indexes, trailer: bytes[position + 1] }
}
