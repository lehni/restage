import {
  concat,
  getView,
  readListItems,
  readText,
  writeText
} from './bytes.js'
import { getScriptIndex } from './lingo/bytecode.js'
import { readSwf } from './swf.js'

// 100.0 as a float's bits, and the id of the Flash xtra:
const flashScale = 0x42c80000
const flashXtraId = new Uint8Array([
  0x78, 0xe7, 0xe0, 0xd0, 0x0a, 0x7f, 0x11, 0xd1,
  0xad, 0x8d, 0x08, 0x00, 0x07, 0x9f, 0x01, 0x6c
])

// Copy cast members by name from one movie into another. Slots, owners and
// everything else stay as they were.
export async function copyMembers(target, source, names) {
  const { container } = target
  if (container.isLittleEndian === source.container.isLittleEndian) {
    // Each member's CASt, and its children (bitmap data, thumbnail, text…)
    // by tag, as target indices with their source payloads:
    const payloadByIndex = new Map(
      names.flatMap(name => {
        const targetIndex = getMember(target, name).index
        const sourceIndex = getMember(source, name).index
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

// Replace a string literal in the compiled script of a script member, which
// is what Director runs. Its source no longer describes the code and goes, so
// the script gets decompiled instead.
export async function replaceLiteral(movie, name, literal, replacement) {
  const { container, config } = movie
  const member = getMember(movie, name)
  const scriptIndex = getScriptIndex(container, member)
  const script = replaceScriptLiteral(
    container.getPayload(scriptIndex),
    literal,
    replacement,
    // Handler records grow by the stack height in Director 8.5:
    config.directorVersion >= 1700 ? 46 : 42
  )
  return container.replacePayloads(
    new Map([
      [
        member.index,
        createSourcelessPayload(container.getPayload(member.index))
      ],
      [scriptIndex, script]
    ])
  )
}

// Write the movie as Shockwave, as Director's Publish does. Script members
// keep their compiled scripts and lose their source:
export async function publishMovie(movie) {
  const { container, config } = movie
  const payloadByIndex = new Map(
    movie.members
      .filter(member => member.type === 'script')
      .map(({ index }) => [
        index,
        createSourcelessPayload(container.getPayload(index))
      ])
  )
  return container.publish(payloadByIndex, config.directorVersion)
}

// Replace the media of a bitmap or Flash member with a Flash movie, keeping
// its name, slot and registration point. A bitmap becomes a Flash member.
export async function replaceAsset(movie, name, asset) {
  const { container } = movie
  const { index, regPoint } = getMember(movie, name)
  const media = container
    .getChildren(index)
    .find(({ tag }) => tag === 'BITD' || tag === 'XMED')
  const signature = readText(asset.subarray(0, 3))
  if (media) {
    if (signature === 'FWS' || signature === 'CWS') {
      return container.replacePayloads(
        new Map([
          [
            index,
            createFlashMember(container.getPayload(index), regPoint, asset)
          ],
          [media.index, createFlashMedia(asset)]
        ]),
        new Map([[media.index, 'XMED']])
      )
    } else {
      throw new Error(`Unsupported asset for '${name}'.`)
    }
  } else {
    throw new Error(`Unable to replace '${name}': no media.`)
  }
}

function getMember(movie, name) {
  const member = movie.members.find(member => member.name === name)
  if (member) {
    return member
  } else {
    throw new Error(`Unknown member: '${name}'.`)
  }
}

// The CASt payload holds u32 type, u32 info length, u32 spec length, the info
// and the spec, big-endian. The info is a list after a header, whose first
// items are the script source and the name:
function readInfoItems(payload) {
  const info = payload.subarray(12, 12 + getView(payload).getUint32(4))
  return readListItems(info, getView(info).getUint32(0))
}

// A copy of a CASt payload with new info items, and a new type and spec:
function createMemberPayload(payload, { items, type, spec }) {
  const view = getView(payload)
  const infoLength = view.getUint32(4)
  const info = payload.subarray(12, 12 + infoLength)
  const listStart = getView(info).getUint32(0)
  const oldSpec = payload.subarray(
    12 + infoLength,
    12 + infoLength + view.getUint32(8)
  )
  const newSpec = spec ?? oldSpec
  const dataLength = items.reduce((length, item) => length + item.length, 0)
  const newInfoLength = listStart + 2 + items.length * 4 + 4 + dataLength
  const result = new Uint8Array(12 + newInfoLength + newSpec.length)
  const resultView = getView(result)
  resultView.setUint32(0, type ?? view.getUint32(0))
  resultView.setUint32(4, newInfoLength)
  resultView.setUint32(8, newSpec.length)
  result.set(info.subarray(0, listStart), 12)
  let offset = 12 + listStart
  resultView.setUint16(offset, items.length)
  offset += 2
  let itemOffset = 0
  for (const item of items) {
    resultView.setUint32(offset, itemOffset)
    offset += 4
    itemOffset += item.length
  }
  resultView.setUint32(offset, dataLength)
  offset += 4
  for (const item of items) {
    result.set(item, offset)
    offset += item.length
  }
  result.set(newSpec, offset)
  return result
}

// A copy of a script member's CASt payload without its source:
function createSourcelessPayload(payload) {
  const [, ...items] = readInfoItems(payload)
  return createMemberPayload(payload, { items: [new Uint8Array(), ...items] })
}

// A Flash member keeps the info of the member it replaces, adds the Flash
// xtra's id and label, and stores its rect and registration point in the
// spec, among the properties Director gives new Flash members:
function createFlashMember(payload, regPoint, swf) {
  const items = readInfoItems(payload)
  const { rect } = readSwf(swf)
  const [left, top, right, bottom] = rect.map(Math.round)
  const [regX, regY] = regPoint
  // prettier-ignore
  const properties = [
    22, 0, 0, 1, 32768, 0, 0, regY, regX, top, left, bottom, right,
    255, 0, 1, 1, 0, 1, 0, 0, 2, 0, 15, flashScale, 0, 0, 0, 0, 0,
    flashScale, 0, 0, 0, 1, 3, 0, 1, 1, 0, 1, 1, 0, 1, 0, 0, 0, 1
  ]
  const xtraName = writeText('flash')
  const spec = new Uint8Array(4 + xtraName.length + 12 + properties.length * 4)
  const view = getView(spec)
  view.setUint32(0, xtraName.length)
  spec.set(xtraName, 4)
  let offset = 4 + xtraName.length
  view.setUint32(offset, spec.length - offset - 4)
  spec.set(writeText('FLSH'), offset + 4)
  view.setUint32(offset + 8, spec.length - offset - 4)
  offset += 12
  for (const value of properties) {
    view.setInt32(offset, value)
    offset += 4
  }
  return createMemberPayload(payload, {
    type: 15,
    items: Array.from({ length: Math.max(items.length, 11) }, (_, index) =>
      index === 9
        ? flashXtraId
        : index === 10
          ? writeText('Flash Movie...\0')
          : items[index] ?? new Uint8Array()
    ),
    spec
  })
}

// Lscr is big-endian. Its literal records (u32 type, u32 offset) point into
// the literal data, where strings are a u32 length and their bytes with a zero
// byte, padded to an even length. Everything after a replaced string moves:
// offsets in the header, the handler records and the literal records.
function replaceScriptLiteral(payload, literal, replacement, recordLength) {
  const string = writeText(replacement + '\0')
  const slot = new Uint8Array(4 + string.length + (string.length % 2))
  getView(slot).setUint32(0, string.length)
  slot.set(string, 4)
  // Strings by the number of their record, read anew after each change, as
  // the records may move too:
  const getString = (bytes, i) => {
    const view = getView(bytes)
    const record = view.getUint32(80) + i * 8
    if (view.getUint32(record) === 1) {
      const offset = view.getUint32(record + 4)
      const start = view.getUint32(88) + offset
      const length = view.getUint32(start)
      return {
        offset,
        start,
        end: start + 4 + length + (length % 2),
        value: readText(bytes.subarray(start + 4, start + 3 + length))
      }
    } else {
      return null
    }
  }
  const count = getView(payload).getUint16(78)
  const matches = Array.from({ length: count }, (_, i) => i).filter(
    i => getString(payload, i)?.value === literal
  )
  if (matches.length) {
    let result = payload
    for (const i of matches) {
      const { offset, start, end } = getString(result, i)
      const delta = slot.length - (end - start)
      result = concat([result.subarray(0, start), slot, result.subarray(end)])
      const view = getView(result)
      const shift = (position, from = end) => {
        const value = view.getUint32(position)
        if (value >= from) {
          view.setUint32(position, value + delta)
        }
      }
      // The header's lengths, and its offsets to what follows the string:
      for (const position of [8, 12, 84]) {
        shift(position, 0)
      }
      for (const position of [52, 62, 68, 74, 80, 88]) {
        shift(position)
      }
      // Bytecode, arguments, locals, globals and line table of each handler:
      const handlers = view.getUint32(74)
      for (let j = 0; j < view.getUint16(72); j++) {
        for (const position of [8, 14, 20, 26, 38]) {
          shift(handlers + j * recordLength + position)
        }
      }
      // The data of the literals after the string, relative to its start:
      const records = view.getUint32(80)
      for (let j = 0; j < count; j++) {
        if (view.getUint32(records + j * 8) !== 4) {
          shift(records + j * 8 + 4, offset + 1)
        }
      }
    }
    return result
  } else {
    throw new Error(`Unknown literal: '${literal}'.`)
  }
}

// XMED holds u32 length, u32 1 and u32 SWF length before the SWF:
function createFlashMedia(swf) {
  const media = new Uint8Array(12 + swf.length)
  const view = getView(media)
  view.setUint32(0, media.length)
  view.setUint32(4, 1)
  view.setUint32(8, swf.length)
  media.set(swf, 12)
  return media
}
