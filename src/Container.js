import {
  concat,
  getView,
  readListItems,
  readPascalString,
  writeText
} from './bytes.js'
import { deflate, inflate } from './inflate.js'

// Director saves movies as RIFX (big-endian, Mac) or XFIR (little-endian,
// Windows), and Shockwave movies as afterburned versions of those (codec FGDM).
// The container knows the chunks, their owners and the casts, but nothing
// about what the chunks contain.
export class Container {
  constructor(bytes) {
    const magic = getTag(bytes, 0)
    if (magic === 'RIFX' || magic === 'XFIR') {
      this.bytes = bytes
      // XFIR stores all numbers little-endian and all fourCCs reversed:
      this.isLittleEndian = magic === 'XFIR'
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
      this.codec = this.getTag(8)
      this.resources =
        this.codec === 'FGDM' ? this.readAfterburnerMap() : this.readMemoryMap()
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

  getTag(offset, bytes = this.bytes) {
    const tag = getTag(bytes, offset)
    return this.isLittleEndian ? [...tag].reverse().join('') : tag
  }

  getTagBytes(tag) {
    const chars = this.isLittleEndian ? [...tag].reverse() : [...tag]
    return Uint8Array.from(chars, char => char.charCodeAt(0))
  }

  // GUIDs store their first three parts as numbers:
  getGuid(bytes) {
    const view = getView(bytes)
    const toHex = (value, length) => value.toString(16).padStart(length, '0')
    const tail = [...bytes.subarray(8)].map(byte => toHex(byte, 2)).join('')
    return [
      toHex(view.getUint32(0, this.isLittleEndian), 8),
      toHex(view.getUint16(4, this.isLittleEndian), 4),
      toHex(view.getUint16(6, this.isLittleEndian), 4),
      tail.slice(0, 4),
      tail.slice(4)
    ].join('-')
  }

  // The bytes of a GUID, as getGuid() reads them:
  getGuidBytes(guid) {
    const [first, second, third, ...rest] = guid.split('-')
    const bytes = new Uint8Array(16)
    const view = getView(bytes)
    view.setUint32(0, parseInt(first, 16), this.isLittleEndian)
    view.setUint16(4, parseInt(second, 16), this.isLittleEndian)
    view.setUint16(6, parseInt(third, 16), this.isLittleEndian)
    bytes.set(
      rest
        .join('')
        .match(/../g)
        .map(byte => parseInt(byte, 16)),
      8
    )
    return bytes
  }

  getUint16(offset) {
    return this.view.getUint16(offset, this.isLittleEndian)
  }

  getUint32(offset) {
    return this.view.getUint32(offset, this.isLittleEndian)
  }

  getPayload(index) {
    return this.resources[index].payload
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

  // Write a copy of the movie with new payloads for resources by index.
  // Resources in `tagByIndex` also change their tag, in the map and KEY*,
  // and the children in `removedChildren` leave KEY*. `addedMembers` go to
  // the first free slots of their casts, each as { castLib, payload,
  // children: [{ tag, payload }] }. Everything else stays as it was.
  async replacePayloads(
    payloadByIndex,
    { tagByIndex = new Map(), removedChildren = [], addedMembers = [] } = {}
  ) {
    const { isLittleEndian } = this
    const payloads = new Map(payloadByIndex)
    const tags = new Map(tagByIndex)
    // The KEY*, CAS* and MCsL payloads change as copies:
    const getCopy = index => {
      if (!payloads.has(index)) {
        payloads.set(index, this.getPayload(index).slice())
      }
      return payloads.get(index)
    }
    for (const { index, key, entry } of [
      ...this.childrenByOwner.values()
    ].flat()) {
      if (tags.has(index)) {
        getCopy(key).set(this.getTagBytes(tags.get(index)), entry + 8)
      }
    }
    // Remove entries from the last one, so the others stay where they are:
    for (const { key, entry } of removedChildren.toSorted(
      (a, b) => b.entry - a.entry
    )) {
      const keys = getCopy(key)
      const view = getView(keys)
      const entryLength = view.getUint16(2, isLittleEndian)
      const count = view.getUint32(8, isLittleEndian)
      const end = view.getUint16(0, isLittleEndian) + count * entryLength
      keys.copyWithin(entry, entry + entryLength, end)
      keys.fill(0, end - entryLength, end)
      view.setUint32(8, count - 1, isLittleEndian)
    }
    if (addedMembers.length) {
      if (this.codec === 'FGDM') {
        throw new Error('Unable to add members to Shockwave movies.')
      }
      // New resources follow the others, members before their children:
      let nextIndex = this.resources.length
      const keyEntries = []
      for (const { castLib, payload, children } of addedMembers) {
        const index = nextIndex++
        payloads.set(index, payload)
        tags.set(index, 'CASt')
        for (const child of children) {
          payloads.set(nextIndex, child.payload)
          tags.set(nextIndex, child.tag)
          keyEntries.push([nextIndex++, index, child.tag])
        }
        this.addToCast(castLib, index, payloads, getCopy)
      }
      const [{ index: key }] = this.getResources('KEY*')
      payloads.set(key, this.addKeys(getCopy(key), keyEntries))
    }
    return this.codec === 'FGDM'
      ? this.replaceAfterburnerPayloads(payloads, tags)
      : this.replaceMemoryMapPayloads(payloads, tags)
  }

  // Put a member resource into the first free slot of its cast's CAS*, or
  // after the last one, which raises the cast's highest slot in MCsL. The
  // member also goes into Sord, the order of the members, as with members
  // imported in Director:
  addToCast(castLib, index, payloads, getCopy) {
    const { id } = this.casts[castLib - 1]
    const cast = this.getChildren(id).find(child => child.tag === 'CAS*')
    const slots = getCopy(cast.index)
    const view = getView(slots)
    // MCsL keeps u16 min, u16 max and u32 id per cast, big-endian:
    const [{ index: listIndex }] = this.getResources('MCsL')
    const list = getCopy(listIndex)
    const listView = getView(list)
    const itemsPerCast = listView.getUint16(8)
    const items = readListItems(list, listView.getUint32(0))
    const range = getView(items[(castLib - 1) * itemsPerCast + 4])
    const count = slots.length / 4
    const free = Array.from({ length: count }, (_, i) => i).find(
      i => view.getInt32(i * 4) === 0
    )
    if (free !== undefined) {
      view.setInt32(free * 4, index)
    } else {
      const grown = new Uint8Array(slots.length + 4)
      grown.set(slots)
      getView(grown).setInt32(slots.length, index)
      payloads.set(cast.index, grown)
      range.setUint16(2, range.getUint16(2) + 1)
    }
    // Sord lists u16 cast and u16 slot numbers after a header with the
    // count twice, big-endian too:
    const [{ index: orderIndex }] = this.getResources('Sord')
    const order = getCopy(orderIndex)
    const length = getView(order).getUint32(8)
    const grownOrder = new Uint8Array(order.length + 4)
    grownOrder.set(order)
    const orderView = getView(grownOrder)
    orderView.setUint32(8, length + 1)
    orderView.setUint32(12, length + 1)
    orderView.setUint16(order.length, castLib)
    orderView.setUint16(order.length + 2, range.getUint16(0) + (free ?? count))
    payloads.set(orderIndex, grownOrder)
  }

  // Add entries of u32 index, u32 owner and the tag to KEY*, growing it
  // when it has no room left for them. Director searches the entries by
  // owner, so they stay sorted by it:
  addKeys(keys, entries) {
    const { isLittleEndian } = this
    const view = getView(keys)
    const headerLength = view.getUint16(0, isLittleEndian)
    const entryLength = view.getUint16(2, isLittleEndian)
    const used = view.getUint32(8, isLittleEndian)
    const count = used + entries.length
    const added = entries.map(([index, owner, tag]) => {
      const entry = new Uint8Array(entryLength)
      getView(entry).setUint32(0, index, isLittleEndian)
      getView(entry).setUint32(4, owner, isLittleEndian)
      entry.set(this.getTagBytes(tag), 8)
      return entry
    })
    const existing = Array.from({ length: used }, (_, i) => {
      const start = headerLength + i * entryLength
      return keys.subarray(start, start + entryLength)
    })
    const getOwner = entry => getView(entry).getUint32(4, isLittleEndian)
    const sorted = [...existing, ...added].toSorted(
      (a, b) => getOwner(a) - getOwner(b)
    )
    const result = new Uint8Array(
      Math.max(keys.length, headerLength + count * entryLength)
    )
    result.set(keys.subarray(0, headerLength))
    sorted.forEach((entry, i) => {
      result.set(entry, headerLength + i * entryLength)
    })
    const resultView = getView(result)
    resultView.setUint32(
      4,
      Math.max(resultView.getUint32(4, isLittleEndian), count),
      isLittleEndian
    )
    resultView.setUint32(8, count, isLittleEndian)
    return result
  }

  // Write changed resources as Director leaves them when it saves: their new
  // chunks go to the end of the file, and the memory map points to them
  // instead of the old ones. New resources take the map's spare entries, and
  // a map without enough of them moves to the end too, larger:
  replaceMemoryMapPayloads(payloadByIndex, tagByIndex) {
    const { bytes, isLittleEndian } = this
    const mapOffset = this.getUint32(24)
    const oldMap = bytes.subarray(
      mapOffset + 8,
      mapOffset + 8 + this.getUint32(mapOffset + 4)
    )
    const headerLength = this.getUint16(mapOffset + 8)
    const entryLength = this.getUint16(mapOffset + 10)
    const capacity = this.getUint32(mapOffset + 12)
    const count = Math.max(
      this.resources.length,
      ...[...payloadByIndex.keys()].map(index => index + 1)
    )
    const isMoved = count > capacity
    const map = new Uint8Array(
      isMoved ? headerLength + count * entryLength : oldMap.length
    )
    map.set(
      isMoved
        ? oldMap.subarray(0, headerLength + this.resources.length * entryLength)
        : oldMap
    )
    const mapView = getView(map)
    mapView.setUint32(4, Math.max(capacity, count), isLittleEndian)
    mapView.setUint32(8, count, isLittleEndian)
    // Chunks start at even offsets, with their tag and length, also after a
    // file that ends on an odd one:
    const getChunkLength = payload => 8 + payload.length + (payload.length % 2)
    const start = bytes.length + (bytes.length % 2)
    const size = [...payloadByIndex.values()].reduce(
      (size, payload) => size + getChunkLength(payload),
      start + (isMoved ? getChunkLength(map) : 0)
    )
    const result = new Uint8Array(size)
    result.set(bytes)
    const view = new DataView(result.buffer)
    const writeChunk = (offset, tag, payload) => {
      result.set(this.getTagBytes(tag), offset)
      view.setUint32(offset + 4, payload.length, isLittleEndian)
      result.set(payload, offset + 8)
    }
    let offset = start
    for (const [index, payload] of payloadByIndex) {
      const tag = tagByIndex.get(index) ?? this.resources[index].tag
      const entry = headerLength + index * entryLength
      writeChunk(offset, tag, payload)
      // Changed resources keep the flags of their entries, new ones start
      // without any:
      if (index >= this.resources.length) {
        map.fill(0, entry, entry + entryLength)
      }
      map.set(this.getTagBytes(tag), entry)
      mapView.setUint32(entry + 4, payload.length, isLittleEndian)
      mapView.setUint32(entry + 8, offset, isLittleEndian)
      offset += getChunkLength(payload)
    }
    if (isMoved) {
      // The map's own entry and imap point to where it moved:
      const mapIndex = this.resources.findIndex(({ tag }) => tag === 'mmap')
      const entry = headerLength + mapIndex * entryLength
      mapView.setUint32(entry + 4, map.length, isLittleEndian)
      mapView.setUint32(entry + 8, offset, isLittleEndian)
      writeChunk(offset, 'mmap', map)
      view.setUint32(24, offset, isLittleEndian)
    } else {
      result.set(map, mapOffset + 8)
    }
    view.setUint32(4, size - 8, isLittleEndian)
    return result
  }

  // Write the movie anew, as Director's Save and Compact does: the resources
  // one after the other in the order of the map, with new payloads by index.
  // Removed resources leave KEY* and join the map's free entries, which its
  // header chains from offset 20 and each entry continues at 16. Nothing of
  // them, nor of earlier saves, stays in the file:
  rewrite(payloadByIndex, removed) {
    if (this.codec === 'MV93') {
      const { bytes, isLittleEndian } = this
      const removedIndices = new Set(removed)
      const payloads = new Map(payloadByIndex)
      for (const { index: key } of this.getResources('KEY*')) {
        const keys = payloads.get(key) ?? this.getPayload(key)
        const view = getView(keys)
        const headerLength = view.getUint16(0, isLittleEndian)
        const entryLength = view.getUint16(2, isLittleEndian)
        const entries = Array.from(
          { length: view.getUint32(8, isLittleEndian) },
          (_, i) => {
            const start = headerLength + i * entryLength
            return keys.subarray(start, start + entryLength)
          }
        ).filter(
          entry =>
            !removedIndices.has(
              getView(entry).getUint32(0, isLittleEndian)
            )
        )
        const result = new Uint8Array(keys.length)
        result.set(keys.subarray(0, headerLength))
        entries.forEach((entry, i) => {
          result.set(entry, headerLength + i * entryLength)
        })
        getView(result).setUint32(8, entries.length, isLittleEndian)
        payloads.set(key, result)
      }
      const mapOffset = this.getUint32(24)
      const map = bytes.slice(
        mapOffset + 8,
        mapOffset + 8 + this.getUint32(mapOffset + 4)
      )
      const mapView = getView(map)
      const headerLength = mapView.getUint16(0, isLittleEndian)
      const entryLength = mapView.getUint16(2, isLittleEndian)
      for (const index of removedIndices) {
        const entry = headerLength + index * entryLength
        map.fill(0, entry, entry + entryLength)
        map.set(this.getTagBytes('free'), entry)
        mapView.setUint16(entry + 12, 0x0c, isLittleEndian)
        mapView.setInt32(
          entry + 16,
          mapView.getInt32(20, isLittleEndian),
          isLittleEndian
        )
        mapView.setInt32(20, index, isLittleEndian)
      }
      const [{ index: mapIndex }] = this.getResources('mmap')
      const [{ index: imapIndex }] = this.getResources('imap')
      const imap = this.getPayload(imapIndex).slice()
      payloads.set(mapIndex, map)
      payloads.set(imapIndex, imap)
      // Chunks start at even offsets after the 12-byte header, which the
      // first entry stands for:
      const chunks = []
      let offset = 12
      for (const [index, { tag }] of this.resources.entries()) {
        if (
          index > 0 &&
          tag !== 'free' &&
          tag !== 'junk' &&
          !removedIndices.has(index)
        ) {
          const payload = payloads.get(index) ?? this.getPayload(index)
          const entry = headerLength + index * entryLength
          mapView.setUint32(entry + 4, payload.length, isLittleEndian)
          mapView.setUint32(entry + 8, offset, isLittleEndian)
          if (index === mapIndex) {
            getView(imap).setUint32(4, offset, isLittleEndian)
          }
          chunks.push({ offset, tag, payload })
          offset += 8 + payload.length + payload.length % 2
        }
      }
      mapView.setUint32(headerLength + 4, offset - 8, isLittleEndian)
      const result = new Uint8Array(offset)
      const view = getView(result)
      result.set(bytes.subarray(0, 12))
      view.setUint32(4, offset - 8, isLittleEndian)
      for (const { offset, tag, payload } of chunks) {
        result.set(this.getTagBytes(tag), offset)
        view.setUint32(offset + 4, payload.length, isLittleEndian)
        result.set(payload, offset + 8)
      }
      return result
    } else {
      throw new Error('Unable to rewrite Shockwave movies.')
    }
  }

  // Shockwave movies keep their resources compressed one after the other, so
  // we write them again: changed resources compressed anew, the others as they
  // were, and a new map of where they all are.
  async replaceAfterburnerPayloads(payloadByIndex, tagByIndex) {
    const { mapOffset, entries, segmentIds, zlibIndex } = this.afterburner
    const payloads = payloadByIndex
    // Resources of the initial load segment are stored in it uncompressed,
    // each after its id, and the segment is compressed as a whole:
    const getPayload = id => payloads.get(id) ?? this.getPayload(id)
    const isSegmentChanged = segmentIds.some(id => payloads.has(id))
    const segment = concat(
      segmentIds.flatMap(id => [writeNumber(id), getPayload(id)])
    )
    const changed = await Promise.all(
      entries.map(({ id, tag }) =>
        tag === 'ILS '
          ? isSegmentChanged && deflate(segment)
          : !segmentIds.includes(id) &&
            payloads.has(id) &&
            deflate(payloads.get(id))
      )
    )
    // Fver and Fcdr stay as they were, and the data of the others follows in
    // the order it had:
    return this.writeAfterburner(
      this.bytes.subarray(0, mapOffset),
      entries
        .map((entry, i) => ({ ...entry, changed: changed[i] }))
        .sort((a, b) => a.offset - b.offset)
        .map(({ id, tag, compression, length, data, changed }) => ({
          id,
          tag: tagByIndex.get(id) ?? tag,
          ...(
            segmentIds.includes(id)
              ? { compression, length: getPayload(id).length, data: null }
              : changed
                ? {
                    compression: zlibIndex,
                    length:
                      tag === 'ILS ' ? segment.length : getPayload(id).length,
                    data: changed
                  }
                : { compression, length, data }
          )
        })),
      this.afterburner
    )
  }

  // Write the movie as Shockwave, as Director's Publish does: without what
  // only the editor uses, with new payloads for resources by index, and all
  // resources compressed, those needed to start in the initial load segment.
  async publish(payloadByIndex, directorVersion) {
    if (this.codec === 'MV93') {
      const getPayload = index => (
        payloadByIndex.get(index) ?? this.getPayload(index)
      )
      const ids = [...this.resources.keys()].filter(
        index => !editorTags.includes(this.resources[index].tag)
      )
      // Director orders the initial load segment by tag, and takes the memory
      // map's id for it:
      const getOrder = index => segmentTags.indexOf(this.resources[index].tag)
      const segmentIds = ids
        .filter(index => getOrder(index) >= 0)
        .sort((a, b) => getOrder(a) - getOrder(b) || a - b)
      const segment = concat(
        segmentIds.flatMap(id => [writeNumber(id), getPayload(id)])
      )
      const [{ index: segmentId }] = this.getResources('mmap')
      // Fver holds the versions of the format, the map and Director, and the
      // name of the version that saved the movie last. VERS lists them, the
      // last first, as u16 major, minor, patch and build. Fcdr lists the
      // compressions used, here only zlib:
      const versions = getView(this.getFirst('VERS'))
      const [major, minor, patch, build] = [4, 6, 8, 10].map(offset =>
        versions.getUint16(offset)
      )
      // Patches only show when there is one, as in 8.5.1:
      const version = patch ? `${major}.${minor}.${patch}` : `${major}.${minor}`
      const versionName = writeText(`${version}#${build}`)
      const compressions = concat([
        new Uint8Array(2),
        this.getGuidBytes(zlibCompression),
        writeText(
          'Macromedia ziplib compression, contact Macromedia, Inc., ' +
          'San Francisco, CA\0'
        )
      ])
      getView(compressions).setUint16(0, 1, this.isLittleEndian)
      const createSection = (tag, data) =>
        concat([this.getTagBytes(tag), writeNumber(data.length), data])
      const head = concat([
        this.bytes.subarray(0, 4),
        new Uint8Array(4),
        this.getTagBytes('FGDM'),
        createSection(
          'Fver',
          concat([
            writeNumber(0x501),
            writeNumber(1),
            writeNumber(directorVersion),
            Uint8Array.of(versionName.length),
            versionName
          ])
        ),
        createSection('Fcdr', await deflate(compressions))
      ])
      const entries = [
        {
          id: segmentId,
          tag: 'ILS ',
          compression: 0,
          length: segment.length,
          data: await deflate(segment)
        },
        ...segmentIds.map(id => ({
          id,
          tag: this.resources[id].tag,
          compression: 0,
          length: getPayload(id).length,
          data: null
        })),
        ...(await Promise.all(
          ids
            .filter(id => !segmentIds.includes(id))
            .map(async id => ({
              id,
              tag: this.resources[id].tag,
              compression: 0,
              length: getPayload(id).length,
              data: await deflate(getPayload(id))
            }))
        ))
      ]
      // Director's maps start with 1 and the highest id:
      return this.writeAfterburner(head, entries, {
        mapNumber: 0,
        tableNumbers: [1, Math.max(...ids, segmentId)],
        bodyNumber: 0
      })
    } else {
      throw new Error(`Unable to publish '${this.codec}' movies.`)
    }
  }

  // Afterburned movies hold their header, Fver and Fcdr (`head`), the map of
  // all resources by id (ABMP), and their data one after the other in the
  // order of `entries` (FGEI). Resources in the initial load segment have no
  // data of their own:
  async writeAfterburner(head, entries, {
    mapNumber,
    tableNumbers,
    bodyNumber
  }) {
    const data = entries.map(entry => entry.data).filter(Boolean)
    const mapEntries = []
    let offset = 0
    for (const { data, ...entry } of entries) {
      if (data) {
        mapEntries.push({ ...entry, offset, compressedLength: data.length })
        offset += data.length
      } else {
        mapEntries.push({
          ...entry,
          offset: 0xffffffff,
          compressedLength: entry.length
        })
      }
    }
    const table = concat([
      ...[...tableNumbers, mapEntries.length].map(writeNumber),
      ...mapEntries
        .sort((a, b) => a.id - b.id)
        .flatMap(entry => [
          ...[
            entry.id,
            entry.offset,
            entry.compressedLength,
            entry.length,
            entry.compression
          ].map(writeNumber),
          this.getTagBytes(entry.tag)
        ])
    ])
    const map = concat([
      writeNumber(mapNumber),
      writeNumber(table.length),
      await deflate(table)
    ])
    const result = concat([
      head,
      this.getTagBytes('ABMP'),
      writeNumber(map.length),
      map,
      this.getTagBytes('FGEI'),
      writeNumber(bodyNumber),
      ...data
    ])
    new DataView(result.buffer).setUint32(
      4,
      result.length - 8,
      this.isLittleEndian
    )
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
      const length = this.getUint32(entry + 4)
      const offset = this.getUint32(entry + 8)
      resources.push({
        tag: this.getTag(entry),
        offset,
        payload: this.bytes.subarray(offset + 8, offset + 8 + length)
      })
    }
    return resources
  }

  readAfterburnerMap() {
    const { bytes, isLittleEndian } = this
    // Afterburner sections have a tag and a variable length number, which
    // stores 7 bits per byte, the highest first:
    let offset = 12
    const readNumber = (bytes, position) => {
      let value = 0
      let byte
      do {
        byte = bytes[position.offset++]
        value = value * 128 + (byte & 127)
      } while (byte & 128)
      return value
    }
    const readSection = () => {
      const tag = this.getTag(offset)
      const position = { offset: offset + 4 }
      const length = readNumber(bytes, position)
      offset = position.offset + length
      return { tag, start: position.offset, end: offset }
    }
    // Fver holds versions, Fcdr the ids of the compressions used, of which
    // only zlib needs undoing here:
    readSection()
    const compressions = readSection()
    const types = inflate(bytes.subarray(compressions.start, compressions.end))
    const isZlib = Array.from(
      { length: getView(types).getUint16(0, isLittleEndian) },
      (_, i) => (
        this.getGuid(types.subarray(2 + i * 16, 18 + i * 16)) ===
        zlibCompression
      )
    )
    // ABMP is the memory map, compressed after a number and its length:
    const mapOffset = offset
    const map = readSection()
    const position = { offset: map.start }
    const mapNumber = readNumber(bytes, position)
    readNumber(bytes, position)
    const table = inflate(bytes.subarray(position.offset, map.end))
    const entry = { offset: 0 }
    const tableNumbers = [readNumber(table, entry), readNumber(table, entry)]
    const entries = Array.from({ length: readNumber(table, entry) }, () => ({
      id: readNumber(table, entry),
      offset: readNumber(table, entry),
      compressedLength: readNumber(table, entry),
      length: readNumber(table, entry),
      compression: readNumber(table, entry),
      tag: this.getTag((entry.offset += 4) - 4, table)
    }))
    // FGEI is followed by the data of all resources. The initial load segment
    // (ILS) comes first and holds those needed to start, each after its id:
    const body = { offset: offset + 4 }
    const bodyNumber = readNumber(bytes, body)
    const getData = ({ offset, compressedLength }) =>
      bytes.subarray(
        body.offset + offset,
        body.offset + offset + compressedLength
      )
    const readData = entry =>
      isZlib[entry.compression] ? inflate(getData(entry)) : getData(entry)
    const resources = []
    for (const { id, tag, ...data } of entries) {
      resources[id] = { tag, payload: null, data }
    }
    const segment = readData(entries.find(({ tag }) => tag === 'ILS '))
    const segmentIds = []
    const item = { offset: 0 }
    while (item.offset < segment.length) {
      const id = readNumber(segment, item)
      const resource = resources[id]
      resource.payload = segment.subarray(
        item.offset,
        (item.offset += resource.data.length)
      )
      segmentIds.push(id)
    }
    for (const resource of resources) {
      if (resource) {
        resource.payload ??= readData(resource.data)
        delete resource.data
      }
    }
    // What replaceAfterburnerPayloads() needs to write the movie again:
    this.afterburner = {
      mapOffset,
      mapNumber,
      tableNumbers,
      entries: entries.map(entry => ({ ...entry, data: getData(entry) })),
      bodyNumber,
      segmentIds,
      zlibIndex: isZlib.indexOf(true)
    }
    return resources
  }

  readKeys() {
    // KEY* lists which resources (bitmap data, text, xtra media…) belong
    // to which cast member:
    const childrenByOwner = new Map()
    for (const { index: key } of this.getResources('KEY*')) {
      const payload = this.getPayload(key)
      const view = getView(payload)
      const getUint32 = offset => view.getUint32(offset, this.isLittleEndian)
      const headerLength = view.getUint16(0, this.isLittleEndian)
      const entryLength = view.getUint16(2, this.isLittleEndian)
      const count = getUint32(8)
      for (let i = 0; i < count; i++) {
        const entry = headerLength + i * entryLength
        const index = getUint32(entry)
        // Shockwave movies keep the keys of what they leave out:
        if (this.resources[index]) {
          const owner = getUint32(entry + 4)
          const children = childrenByOwner.get(owner) || []
          children.push({
            index,
            tag: this.getTag(entry + 8, payload),
            // Where the entry sits in its KEY*, for replacePayloads():
            key,
            entry
          })
          childrenByOwner.set(owner, children)
        }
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

// What Director's Publish leaves out, as only the editor uses it:
const editorTags = [
  'RIFX',
  'imap',
  'mmap',
  'free',
  'junk',
  'Thum',
  'FCOL',
  'SCRF',
  'PUBL',
  'GRID',
  'ediM'
]

// What it puts into the initial load segment, in its order:
const segmentTags = [
  'KEY*',
  'DRCF',
  'XTRl',
  'Sord',
  'CAS*',
  'CASt',
  'Lctx',
  'LctX',
  'Lnam',
  'VWSC',
  'Lscr',
  'Fmap',
  'VWLB',
  'VWFI',
  'MCsL',
  'Cinf',
  'ccl ',
  'Chan'
]

// The id of Macromedia's zlib compression, as Fcdr lists it:
const zlibCompression = 'ac99e904-0070-0b36-0000-080007377a34'

// The variable length numbers of Afterburner, 7 bits per byte, the highest
// first:
function writeNumber(value) {
  const bytes = [value % 128]
  while ((value = Math.floor(value / 128)) > 0) {
    bytes.unshift((value % 128) | 128)
  }
  return Uint8Array.from(bytes)
}

function getTag(bytes, offset) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}
