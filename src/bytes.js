// Director's list chunks, used by the cast list and the member info blocks:
// at `start`, u16 item count, u32 offsets[count], u32 data length, data.
export function getListItems(bytes, start) {
  const view = getView(bytes)
  const count = view.getUint16(start)
  const dataStart = start + 2 + count * 4 + 4
  const dataLength = view.getUint32(dataStart - 4)
  return Array.from({ length: count }, (_, i) => {
    const from = view.getUint32(start + 2 + i * 4)
    const to = i + 1 < count
      ? view.getUint32(start + 2 + (i + 1) * 4)
      : dataLength
    return bytes.subarray(dataStart + from, dataStart + to)
  })
}

export function getPascalString(bytes) {
  return bytes?.length ? getLatin1(bytes.subarray(1, 1 + bytes[0])) : ''
}

export function getLatin1(bytes) {
  return bytes ? new TextDecoder('latin1').decode(bytes) : ''
}

export function getView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
}
