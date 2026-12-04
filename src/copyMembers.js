// Copy cast members by name from one movie into another, as Director leaves
// changed resources when it saves: their new chunks go to the end of the
// file, and the memory map points to them instead of the old ones. Slots,
// owners and everything else stay as they were.
export function copyMembers(target, source, names) {
  const { container } = target
  const { isLittleEndian } = container
  if (isLittleEndian === source.container.isLittleEndian) {
    // Pairs of target and source resource indices: each member's CASt, and
    // its children (bitmap data, thumbnail, text…) by tag:
    const copies = names.flatMap(name => {
      const targetIndex = getMemberIndex(target, name)
      const sourceIndex = getMemberIndex(source, name)
      const children = container.getChildren(targetIndex)
      return [
        [targetIndex, sourceIndex],
        ...source.container.getChildren(sourceIndex).map(({ tag, index }) => {
          const child = children.find(child => child.tag === tag)
          if (child) {
            return [child.index, index]
          } else {
            throw new Error(`Unable to copy '${name}': no '${tag}' in target.`)
          }
        })
      ]
    })
    // Chunks start at even offsets, with their tag and length:
    const chunks = copies.map(([targetIndex, sourceIndex]) => {
      const { offset, length } = source.container.resources[sourceIndex]
      return {
        targetIndex,
        length,
        bytes: source.container.bytes.subarray(offset, offset + 8 + length)
      }
    })
    const size = chunks.reduce(
      (size, { bytes }) => size + bytes.length + (bytes.length % 2),
      container.bytes.length
    )
    const bytes = new Uint8Array(size)
    bytes.set(container.bytes)
    const view = new DataView(bytes.buffer)
    // The imap at 12 points to the mmap, whose entries hold a resource's
    // tag, length and offset:
    const map = view.getUint32(24, isLittleEndian) + 8
    const headerLength = view.getUint16(map, isLittleEndian)
    const entryLength = view.getUint16(map + 2, isLittleEndian)
    let offset = container.bytes.length
    for (const { targetIndex, length, bytes: chunk } of chunks) {
      const entry = map + headerLength + targetIndex * entryLength
      bytes.set(chunk, offset)
      view.setUint32(entry + 4, length, isLittleEndian)
      view.setUint32(entry + 8, offset, isLittleEndian)
      offset += chunk.length + (chunk.length % 2)
    }
    view.setUint32(4, size - 8, isLittleEndian)
    return bytes
  } else {
    throw new Error('Unable to copy members between RIFX and XFIR movies.')
  }
}

function getMemberIndex(movie, name) {
  const member = movie.members.find(member => member.name === name)
  if (member) {
    return member.index
  } else {
    throw new Error(`Unknown member: '${name}'.`)
  }
}
