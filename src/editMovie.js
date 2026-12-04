import { getView, readListItems, readText, writeText } from './bytes.js'

// Copy cast members by name from one movie into another. Slots, owners and
// everything else stay as they were.
export function copyMembers(target, source, names) {
  const { container } = target
  if (container.isLittleEndian === source.container.isLittleEndian) {
    // Each member's CASt, and its children (bitmap data, thumbnail, text…)
    // by tag, as target indices with their source payloads:
    const payloadByIndex = new Map(
      names.flatMap(name => {
        const targetIndex = getMemberIndex(target, name)
        const sourceIndex = getMemberIndex(source, name)
        const children = container.getChildren(targetIndex)
        return [
          [targetIndex, source.container.getPayload(sourceIndex)],
          ...source.container.getChildren(sourceIndex).map(({ tag, index }) => {
            const child = children.find(child => child.tag === tag)
            if (child) {
              return [child.index, source.container.getPayload(index)]
            } else {
              throw new Error(
                `Unable to copy '${name}': no '${tag}' in target.`
              )
            }
          })
        ]
      })
    )
    return container.replacePayloads(payloadByIndex)
  } else {
    throw new Error('Unable to copy members between RIFX and XFIR movies.')
  }
}

// Replace text in the source of a script member. The player compiles scripts
// from their source, but Director runs their compiled code, which stays as
// it was.
export function replaceText(movie, name, text, replacement) {
  const { container } = movie
  const index = getMemberIndex(movie, name)
  // The CASt payload holds u32 type, u32 info length, u32 spec length, the
  // info and the spec, big-endian. The info is a list after a header, whose
  // first item is the script source:
  const payload = container.getPayload(index)
  const view = getView(payload)
  const infoLength = view.getUint32(4)
  const info = payload.subarray(12, 12 + infoLength)
  const listStart = getView(info).getUint32(0)
  const [source, ...items] = readListItems(info, listStart)
  const sourceText = readText(source)
  if (sourceText.includes(text)) {
    const list = [
      writeText(sourceText.replaceAll(text, replacement)),
      ...items
    ]
    const dataLength = list.reduce((length, item) => length + item.length, 0)
    const newInfoLength = listStart + 2 + list.length * 4 + 4 + dataLength
    const result = new Uint8Array(payload.length - infoLength + newInfoLength)
    const resultView = getView(result)
    result.set(payload.subarray(0, 12))
    resultView.setUint32(4, newInfoLength)
    result.set(info.subarray(0, listStart), 12)
    let offset = 12 + listStart
    resultView.setUint16(offset, list.length)
    offset += 2
    let itemOffset = 0
    for (const item of list) {
      resultView.setUint32(offset, itemOffset)
      offset += 4
      itemOffset += item.length
    }
    resultView.setUint32(offset, dataLength)
    offset += 4
    for (const item of list) {
      result.set(item, offset)
      offset += item.length
    }
    result.set(payload.subarray(12 + infoLength), offset)
    return container.replacePayloads(new Map([[index, result]]))
  } else {
    throw new Error(`Unknown text: '${text}'.`)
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
