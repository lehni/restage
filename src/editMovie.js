import {
  concat,
  getView,
  readListItems,
  readText,
  writeListItems,
  writeText
} from './bytes.js'
import { assembleScript } from './lingo/assemble.js'
import {
  getContextScripts,
  getNamesIndex,
  getScriptIndex,
  readCompiledScripts,
  writeEmptyContext,
  writeNames,
  writeScript
} from './lingo/bytecode.js'
import { writeEmptyScore } from './Score.js'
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

// Replace what a member holds: a script's Lingo source, or the media of a
// bitmap or Flash member with a Flash movie:
export async function replaceMember(movie, name, content) {
  const member = getMember(movie, name)
  return typeof content === 'string'
    ? replaceSource(movie, member, content)
    : replaceMedia(movie, member, content)
}

// Add a member with a Flash movie, in the first free slot of its cast.
// Scripts would also need their compiled forms and a place in the cast's
// script context, which only replacing them has:
export async function addMember(
  movie,
  name,
  content,
  { castLib = 1, regPoint = [0, 0] } = {}
) {
  if (movie.members.some(member => member.name === name)) {
    throw new Error(`Unable to add '${name}': the movie has it.`)
  } else if (typeof content === 'string') {
    throw new Error(`Unable to add '${name}': only Flash movies can be added.`)
  } else if (isFlashMovie(content)) {
    return movie.container.replacePayloads(new Map(), {
      addedMembers: [
        {
          castLib,
          payload: createFlashMember(createNewMember(name), regPoint, content),
          children: [{ tag: 'XMED', payload: createFlashMedia(content) }]
        }
      ]
    })
  } else {
    throw new Error(`Unsupported content for '${name}'.`)
  }
}

// Compile a script member's new source as Director does, for the Director
// that compiled it before. Names new to the cast go to the end of the names
// its scripts share:
async function replaceSource(movie, member, source) {
  const { container } = movie
  const { header, names, compilerVersion } =
    readCompiledScripts(movie).get(member)
  // Director keeps sources with \r line ends:
  const text = source.replace(/\r\n|\n/g, '\r')
  const items = readInfoItems(container.getPayload(member.index))
  const memberPayload = createMemberPayload(
    container.getPayload(member.index),
    { items: [writeText(text), ...items.slice(1)] }
  )
  const script = assembleScript(text, { names: [...names], compilerVersion })
  const namesIndex = getNamesIndex(container, member.castLib)
  return container.replacePayloads(
    new Map([
      [member.index, memberPayload],
      [getScriptIndex(container, member), writeScript({ ...script, header })],
      [namesIndex, writeNames(container.getPayload(namesIndex), script.names)]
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

// Write the movie without its members, compiled scripts, score and labels,
// and without the names and paths in its file info: a shell of the format
// the Director that saved it wrote, for tests to fill with their own members.
export function emptyMovie(movie) {
  const { container } = movie
  const payloadByIndex = new Map()
  const removed = []
  for (const cast of container.casts) {
    // Members go with their media and thumbnails, and casts without members
    // have no slots:
    for (const index of cast.indexBySlot.values()) {
      removed.push(
        index,
        ...container.getChildren(index).map(({ index }) => index)
      )
    }
    for (const { index, tag } of container.getChildren(cast.id)) {
      if (tag === 'CAS*') {
        removed.push(index)
      } else if (tag === 'Lctx' || tag === 'LctX') {
        const context = container.getPayload(index)
        const namesIndex = getNamesIndex(container, cast.number)
        removed.push(...getContextScripts(context))
        payloadByIndex.set(index, writeEmptyContext(context))
        payloadByIndex.set(
          namesIndex,
          writeNames(container.getPayload(namesIndex), [])
        )
      }
    }
  }
  // The cast list gives each cast an empty range, from its first slot to the
  // one before:
  const [{ index: listIndex }] = container.getResources('MCsL')
  const list = container.getPayload(listIndex).slice()
  const listView = getView(list)
  const itemsPerCast = listView.getUint16(8)
  const items = readListItems(list, listView.getUint32(0))
  for (const cast of container.casts) {
    const range = getView(items[(cast.number - 1) * itemsPerCast + 4])
    range.setUint16(2, range.getUint16(0) - 1)
  }
  payloadByIndex.set(listIndex, list)
  // Sord keeps its header, with no members to order:
  const [{ index: orderIndex }] = container.getResources('Sord')
  const order = container.getPayload(orderIndex).slice(0, 20)
  getView(order).setUint32(8, 0)
  getView(order).setUint32(12, 0)
  payloadByIndex.set(orderIndex, order)
  const [{ index: scoreIndex }] = container.getResources('VWSC')
  payloadByIndex.set(
    scoreIndex,
    writeEmptyScore(container.getPayload(scoreIndex))
  )
  // No labels, and no publish settings, which name the files the movie was
  // published as:
  for (const tag of ['VWLB', 'PUBL']) {
    removed.push(...container.getResources(tag).map(({ index }) => index))
  }
  // The file info names who created and last saved the movie, and where:
  for (const { index } of container.getResources('VWFI')) {
    const info = container.getPayload(index)
    const start = getView(info).getUint32(0)
    payloadByIndex.set(
      index,
      writeListItems(
        info.subarray(0, start),
        readListItems(info, start).map((item, i) =>
          i >= 1 && i <= 3 ? new Uint8Array() : item
        )
      )
    )
  }
  return container.rewrite(payloadByIndex, removed)
}

// Replace the media of a bitmap or Flash member with a Flash movie, keeping
// its name, slot and registration point. A bitmap becomes a Flash member.
async function replaceMedia(movie, member, asset) {
  const { container } = movie
  const { index, name, regPoint } = member
  const children = container.getChildren(index)
  const media = children.find(({ tag }) => tag === 'BITD' || tag === 'XMED')
  // Flash members have no thumbnail, and Director drops the media of those
  // that keep the bitmap's when it saves the movie:
  const thumbnail = children.find(({ tag }) => tag === 'Thum')
  if (media) {
    if (isFlashMovie(asset)) {
      return container.replacePayloads(
        new Map([
          [
            index,
            createFlashMember(container.getPayload(index), regPoint, asset)
          ],
          [media.index, createFlashMedia(asset)]
        ]),
        {
          tagByIndex: new Map([[media.index, 'XMED']]),
          removedChildren: thumbnail ? [thumbnail] : []
        }
      )
    } else {
      throw new Error(`Unsupported content for '${name}'.`)
    }
  } else {
    throw new Error(`Unable to replace '${name}': no media.`)
  }
}

function isFlashMovie(bytes) {
  const signature = readText(bytes.subarray(0, 3))
  return signature === 'FWS' || signature === 'CWS'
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
  const newInfo = writeListItems(
    info.subarray(0, getView(info).getUint32(0)),
    items
  )
  const newSpec = (
    spec ??
    payload.subarray(
      12 + infoLength,
      12 + infoLength + view.getUint32(8)
    )
  )
  const header = new Uint8Array(12)
  const headerView = getView(header)
  headerView.setUint32(0, type ?? view.getUint32(0))
  headerView.setUint32(4, newInfo.length)
  headerView.setUint32(8, newSpec.length)
  return concat([header, newInfo, newSpec])
}

// The CASt payload of a new member, with the info header Director writes
// for those and the name as its only item after the empty script source:
function createNewMember(name) {
  const header = new Uint8Array(20)
  getView(header).setUint32(0, header.length)
  const payload = new Uint8Array(12 + header.length + 6)
  const view = getView(payload)
  view.setUint32(4, header.length + 6)
  payload.set(header, 12)
  const text = writeText(name)
  return createMemberPayload(payload, {
    items: [new Uint8Array(), Uint8Array.of(text.length, ...text)]
  })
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
