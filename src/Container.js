import { getView, readListItems, readPascalString } from './bytes.js'

// Director saves movies as RIFX (big-endian, Mac) or XFIR (little-endian,
// Windows). The container knows the chunks, their owners and the casts, but
// nothing about what the chunks contain.
export class Container {
  constructor(bytes) {
    const magic = getTag(bytes, 0)
    if (magic === 'RIFX' || magic === 'XFIR') {
      this.bytes = bytes
      // XFIR stores all numbers little-endian and all fourCCs reversed:
      this.isLittleEndian = magic === 'XFIR'
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
      this.codec = this.getTag(8)
      this.resources = this.readMemoryMap()
      this.childrenByOwner = this.readKeys()
      this.casts = this.readCasts()
      // The memberRef of each member resource, member(slot, castLib) in Lingo:
      this.memberRefByIndex = new Map(
        this.casts.flatMap(({ number, indexBySlot }) =>
          [...indexBySlot].map(([slot, index]) => [
            index,
            { castLib: number, slot }
          ])
        )
      )
    } else {
      throw new Error(`Invalid Director file: '${magic}'.`)
    }
  }

  getTag(offset) {
    const tag = getTag(this.bytes, offset)
    return this.isLittleEndian ? [...tag].reverse().join('') : tag
  }

  getUint16(offset) {
    return this.view.getUint16(offset, this.isLittleEndian)
  }

  getUint32(offset) {
    return this.view.getUint32(offset, this.isLittleEndian)
  }

  getPayload(index) {
    const { offset, length } = this.resources[index]
    return this.bytes.subarray(offset + 8, offset + 8 + length)
  }

  getResources(tag) {
    return this.resources
      .map((resource, index) => ({ ...resource, index }))
      .filter(resource => resource.tag === tag)
  }

  getFirst(tag) {
    const [resource] = this.getResources(tag)
    return resource ? this.getPayload(resource.index) : null
  }

  getChildren(ownerIndex) {
    return this.childrenByOwner.get(ownerIndex) || []
  }

  getChild(ownerIndex, tag) {
    const child = this.getChildren(ownerIndex).find(child => child.tag === tag)
    return child ? this.getPayload(child.index) : null
  }

  // Write a copy of the movie with new payloads for resources by index, as
  // Director leaves changed resources when it saves: their new chunks go to
  // the end of the file, and the memory map points to them instead of the old
  // ones. Resources in `tagByIndex` also change their tag, in their chunk, the
  // memory map and KEY*. Everything else stays as it was.
  replacePayloads(payloadByIndex, tagByIndex = new Map()) {
    const { bytes, isLittleEndian } = this
    // Chunks start at even offsets, with their tag and length:
    const size = [...payloadByIndex.values()].reduce(
      (size, payload) => size + 8 + payload.length + (payload.length % 2),
      bytes.length
    )
    const result = new Uint8Array(size)
    result.set(bytes)
    const view = new DataView(result.buffer)
    const setTag = (offset, tag) => {
      const chars = isLittleEndian ? [...tag].reverse() : [...tag]
      result.set(
        chars.map(char => char.charCodeAt(0)),
        offset
      )
    }
    const map = this.getUint32(24) + 8
    const headerLength = this.getUint16(map)
    const entryLength = this.getUint16(map + 2)
    let offset = bytes.length
    for (const [index, payload] of payloadByIndex) {
      const entry = map + headerLength + index * entryLength
      const { offset: oldOffset } = this.resources[index]
      result.set(bytes.subarray(oldOffset, oldOffset + 4), offset)
      view.setUint32(offset + 4, payload.length, isLittleEndian)
      result.set(payload, offset + 8)
      view.setUint32(entry + 4, payload.length, isLittleEndian)
      view.setUint32(entry + 8, offset, isLittleEndian)
      if (tagByIndex.has(index)) {
        setTag(offset, tagByIndex.get(index))
        setTag(entry, tagByIndex.get(index))
      }
      offset += 8 + payload.length + (payload.length % 2)
    }
    for (const { index, keyOffset } of [
      ...this.childrenByOwner.values()
    ].flat()) {
      if (tagByIndex.has(index)) {
        setTag(keyOffset + 8, tagByIndex.get(index))
      }
    }
    view.setUint32(4, size - 8, isLittleEndian)
    return result
  }

  readMemoryMap() {
    // The imap chunk at 12 points to the mmap, the table of all resources:
    const body = this.getUint32(24) + 8
    const headerLength = this.getUint16(body)
    const entryLength = this.getUint16(body + 2)
    const count = this.getUint32(body + 8)
    const resources = []
    for (let i = 0; i < count; i++) {
      const entry = body + headerLength + i * entryLength
      resources.push({
        tag: this.getTag(entry),
        length: this.getUint32(entry + 4),
        offset: this.getUint32(entry + 8)
      })
    }
    return resources
  }

  readKeys() {
    // KEY* lists which resources (bitmap data, text, xtra media…) belong
    // to which cast member:
    const childrenByOwner = new Map()
    for (const { offset } of this.getResources('KEY*')) {
      const body = offset + 8
      const headerLength = this.getUint16(body)
      const entryLength = this.getUint16(body + 2)
      const count = this.getUint32(body + 8)
      for (let i = 0; i < count; i++) {
        const entry = body + headerLength + i * entryLength
        const owner = this.getUint32(entry + 4)
        const children = childrenByOwner.get(owner) || []
        children.push({
          index: this.getUint32(entry),
          tag: this.getTag(entry + 8),
          keyOffset: entry
        })
        childrenByOwner.set(owner, children)
      }
    }
    return childrenByOwner
  }

  readCasts() {
    // MCsL lists the cast libraries, big-endian in both containers:
    // u32 data offset, u16, u16 cast count, u16 items per cast, u16, then a
    // list of items. Per cast: name, path (empty for internal casts),
    // preload setting, and u16 min member, u16 max member, u32 id.
    const list = this.getFirst('MCsL')
    if (list) {
      const view = getView(list)
      const count = view.getUint16(6)
      const itemsPerCast = view.getUint16(8)
      const items = readListItems(list, view.getUint32(0))
      return Array.from({ length: count }, (_, i) => {
        const getItem = n => items[i * itemsPerCast + n]
        const range = getView(getItem(4))
        const minMember = range.getUint16(0)
        const id = range.getUint32(4)
        return {
          number: i + 1,
          name: readPascalString(getItem(1)),
          path: readPascalString(getItem(2)),
          id,
          indexBySlot: this.readCastSlots(id, minMember)
        }
      })
    } else {
      throw new Error('Unsupported movie: no cast list (MCsL).')
    }
  }

  readCastSlots(id, minMember) {
    // An internal cast's CAS* is the KEY* child owned by the cast's id. Its
    // entries are big-endian member resource indices, one per slot:
    const indexBySlot = new Map()
    const cast = this.getChildren(id).find(child => child.tag === 'CAS*')
    if (cast) {
      const view = getView(this.getPayload(cast.index))
      for (let i = 0; i * 4 < view.byteLength; i++) {
        const index = view.getInt32(i * 4)
        if (index > 0) {
          indexBySlot.set(minMember + i, index)
        }
      }
    }
    return indexBySlot
  }
}

function getTag(bytes, offset) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}
