// A CASt payload is big-endian in both containers: u32 type, u32 info length,
// u32 spec length, the info block (script source, name, …) and the spec.
// What we don't understand yet is kept as raw hex, never guessed.

import {
  getView,
  readListItems,
  readPascalString,
  readRect,
  readText
} from './bytes.js'
import { readFont } from './fonts.js'
import { getPaletteId } from './palettes.js'
import { readRichText } from './texts.js'
import { readVectorShape, scaleModes } from './vectorShapes.js'
import { Score } from './Score.js'

const typeNames = {
  1: 'bitmap',
  2: 'filmLoop',
  3: 'field',
  4: 'palette',
  5: 'picture',
  6: 'sound',
  7: 'button',
  8: 'shape',
  9: 'movie',
  10: 'digitalVideo',
  11: 'script',
  12: 'text',
  15: 'xtra'
}

const shapeTypes = { 1: 'rect', 2: 'roundRect', 3: 'oval', 4: 'line' }
const scriptTypes = { 1: 'score', 3: 'movie', 7: 'parent' }
const boxTypes = { 0: 'adjust', 1: 'scroll', 2: 'fixed', 3: 'limit' }
const alignments = { 0: 'left', 1: 'center', [-1]: 'right' }
const buttonTypes = { 1: 'pushButton', 2: 'checkBox', 3: 'radioButton' }

export function decodeMember(container, index) {
  const payload = container.getPayload(index)
  const view = getView(payload)
  const typeId = view.getUint32(0)
  const infoLength = view.getUint32(4)
  const specLength = view.getUint32(8)
  const info = payload.subarray(12, 12 + infoLength)
  const spec = payload.subarray(12 + infoLength, 12 + infoLength + specLength)
  // The info block is a list chunk after a u32 header length:
  const items = info.length
    ? readListItems(info, getView(info).getUint32(0))
    : []
  const type = typeNames[typeId] || 'unknown'
  const decode = decoders[type]
  const { castLib = null, slot = null } = (
    container.memberRefByIndex.get(index) || {}
  )
  return {
    castLib,
    slot,
    index,
    type,
    typeId,
    name: readPascalString(items[1]),
    ...(
      decode
        ? decode({ container, index, info, spec, items, castLib })
        : { raw: getHex(spec) }
    )
  }
}

const decoders = {
  // The info block's header holds the number of the compiled script in its
  // cast's script context:
  script({ info, spec, items }) {
    return {
      scriptType: getName(scriptTypes, getView(spec).getUint16(0), 'script'),
      scriptNumber: getView(info).getUint32(16),
      // Director 7 ends some sources with a null byte:
      source: readText(items[0]).replaceAll('\r', '\n').replace(/\0+$/, '')
    }
  },

  shape({ spec }) {
    const view = getView(spec)
    return {
      shapeType: getName(shapeTypes, view.getUint16(0), 'shape'),
      rect: readRect(view, 2),
      pattern: view.getUint16(10),
      foreColor: spec[12],
      backColor: spec[13],
      isFilled: spec[14] !== 0,
      // Stored plus one, as in the score:
      lineSize: Math.max(spec[15] - 1, 0),
      lineDirection: spec[16]
    }
  },

  // Sounds keep their format in sndH and their samples in sndS, as
  // big-endian PCM with interleaved channels:
  sound({ container, index }) {
    const header = container.getChild(index, 'sndH')
    // Shockwave movies only keep them compressed to MP3, after an 82-byte
    // header:
    const compressed = container.getChild(index, 'snd ')
    if (header) {
      const view = getView(header)
      const sampleCount = view.getUint32(0x28)
      const sampleRate = view.getUint32(0x2c)
      const sampleSize = view.getUint32(0x44)
      const channelCount = view.getUint32(0x4c)
      if (sampleSize !== 16) {
        throw new Error(`Unsupported sound sample size: '${sampleSize}'.`)
      }
      const data = getView(container.getChild(index, 'sndS'))
      const samples = Array.from(
        { length: channelCount },
        () => new Float32Array(sampleCount)
      )
      for (let i = 0; i < sampleCount; i++) {
        for (let channel = 0; channel < channelCount; channel++) {
          samples[channel][i] = (
            data.getInt16((i * channelCount + channel) * 2) / 32768
          )
        }
      }
      return { sampleRate, sampleSize, channelCount, samples }
    } else if (compressed) {
      return { mp3: compressed.subarray(82) }
    } else {
      return {}
    }
  },

  // Film loops are scores of their own, in a rect around their sprites. Their
  // sprites name members of the loop's own cast library as -1:
  filmLoop({ container, index, spec, castLib }) {
    const score = new Score(container.getChild(index, 'SCVW'))
    for (const { sprites } of score.frames) {
      for (const { member } of sprites) {
        if (member.castLib === -1) {
          member.castLib = castLib
        }
      }
    }
    return createFilmLoop(score, readRect(getView(spec), 0))
  },

  bitmap({ spec }) {
    const view = getView(spec)
    const rect = readRect(view, 2)
    const [left, top, right, bottom] = rect
    const width = right - left
    const height = bottom - top
    return {
      rect,
      // The row length in bytes, rows are padded:
      rowBytes: view.getUint16(0) & 0x7fff,
      width,
      height,
      // Byte 22 has flags: 0x20 centres the registration point, whatever is
      // stored, 0x10 draws the alpha channel (`useAlpha`):
      regPoint:
        spec[22] & 0x20
          ? [Math.floor(width / 2), Math.floor(height / 2)]
          : [view.getInt16(20), view.getInt16(18)],
      useAlpha: !!(spec[22] & 0x10),
      depth: spec.length > 23 ? spec[23] : 1,
      palette:
        spec.length >= 28
          ? { castLib: view.getInt16(24), id: getPaletteId(view.getInt16(26)) }
          : null
    }
  },

  // Fields keep their box and format in the spec, their text and style runs
  // in STXT:
  field({ container, index, spec }) {
    const view = getView(spec)
    const stxt = container.getChild(index, 'STXT')
    return {
      text: readStyledText(stxt),
      runs: readStyleRuns(stxt, readFontMap(container.getFirst('Fmap'))),
      paragraphs: [
        {
          position: 0,
          alignment: alignments[view.getInt16(4)],
          leftIndent: 0,
          firstIndent: 0,
          fixedLineSpace: 0,
          spaceBefore: 0,
          spaceAfter: 0,
          tabs: []
        }
      ],
      rect: readRect(view, 14),
      // Colours are 16 bits each:
      bgColor: [6, 8, 10].map(offset => view.getUint16(offset) >> 8),
      border: spec[0],
      margin: spec[1],
      boxDropShadow: spec[2],
      boxType: getName(boxTypes, spec[3], 'box'),
      // The flags hold editable in bit 0, auto tab in bit 1 and don't wrap in
      // bit 2:
      editable: !!(spec[25] & 1),
      autoTab: !!(spec[25] & 2),
      wordWrap: !(spec[25] & 4),
      scrollTop: 0
    }
  },

  // Buttons are fields with their type after the field's spec, and start
  // unchecked:
  button(member) {
    return {
      ...decoders.field(member),
      buttonType: getName(
        buttonTypes,
        getView(member.spec).getUint16(28),
        'button'
      ),
      hilite: false
    }
  },

  text: decodeText,

  xtra({ container, index, spec, items }) {
    // Xtra members (Flash, vectorShape, text, font…) start their spec with
    // the name of the xtra that owns them:
    const view = getView(spec)
    const length = view.getUint32(0)
    const xtraName = readText(spec.subarray(4, 4 + length))
    return {
      xtraName,
      raw: getHex(spec),
      ...(xtraName === 'flash' && {
        ...readFlashSpec(spec.subarray(4 + length)),
        ...readFlashMedia(container, index, items)
      }),
      ...(xtraName === 'vectorShape' &&
        readVectorShape(spec.subarray(4 + length))),
      ...(xtraName === 'text' && {
        ...readRichText(container.getChild(index, 'XMED')),
        // The text xtra's own data follows its length:
        editable: !!view.getUint32(8 + length),
        autoTab: !!view.getUint32(20 + length)
      }),
      ...(xtraName === 'font' && {
        font: readFont(container.getChild(index, 'XMED'))
      })
    }
  }
}

function decodeText({ container, index }) {
  return { text: readStyledText(container.getChild(index, 'STXT')) }
}

function getName(names, number, kind) {
  const name = names[number]
  if (name) {
    return name
  } else {
    throw new Error(`Unknown ${kind} type: '${number}'.`)
  }
}

// What `new(#field)` makes, as Director 8.5 does on Windows:
export function createField() {
  return {
    ...createEmptyText(),
    rect: [0, 0, 200, 16],
    border: 0,
    margin: 0,
    boxDropShadow: 0,
    boxType: 'adjust',
    editable: false,
    autoTab: false,
    wordWrap: true,
    scrollTop: 0
  }
}

// What `new(#text)` makes, as Director 8.5 does on Windows:
export function createText() {
  return {
    xtraName: 'text',
    ...createEmptyText(),
    rect: [0, 0, 500, 15],
    editable: false,
    autoTab: false
  }
}

// Film loops play a score in a rect, with the registration point in its
// centre. `new(#filmLoop)` makes an empty one:
export function createFilmLoop(score = new Score(), rect = [0, 0, 0, 0]) {
  const [left, top, right, bottom] = rect
  const width = right - left
  const height = bottom - top
  return {
    rect,
    width,
    height,
    regPoint: [Math.floor(width / 2), Math.floor(height / 2)],
    score
  }
}

// What `new(#bitmap)` makes, until an image is set:
export function createBitmap() {
  return {
    image: { width: 0, height: 0, rgba: new Uint8ClampedArray() },
    width: 0,
    height: 0,
    depth: 32,
    rect: [0, 0, 0, 0],
    regPoint: [0, 0]
  }
}

// New fields and text members start empty, in black Arial 12 on white:
function createEmptyText() {
  return {
    text: '',
    runs: [
      {
        position: 0,
        font: 'Arial',
        size: 12,
        color: [0, 0, 0],
        bold: false,
        italic: false,
        underline: false
      }
    ],
    paragraphs: [
      {
        position: 0,
        alignment: 'left',
        leftIndent: 0,
        firstIndent: 0,
        fixedLineSpace: 0,
        spaceBefore: 0,
        spaceAfter: 0,
        tabs: []
      }
    ],
    bgColor: [255, 255, 255]
  }
}

// What `new(#flash)` makes, until it links to a file:
export function createFlash() {
  return {
    xtraName: 'flash',
    fileName: '',
    swf: null,
    rect: [0, 0, 0, 0],
    movieRect: [0, 0, 0, 0],
    width: 0,
    height: 0,
    regPoint: [0, 0],
    movieRegPoint: [0, 0],
    origin: null,
    scale: 100,
    scaleMode: 'autoSize',
    directToStage: false,
    clickMode: 'opaque'
  }
}

// Flash members scale their movie's rect and registration point in percent:
export function scaleFlash(member) {
  const scale = value => Math.round(value * member.scale / 100)
  const [left, top, right, bottom] = member.movieRect.map(scale)
  member.rect = [left, top, right, bottom]
  member.width = right - left
  member.height = bottom - top
  member.regPoint = member.movieRegPoint.map(scale)
}

function readFlashSpec(data) {
  // u32 length, 'FLSH', u32 length, then the member's properties as i32s,
  // with directToStage at 32, the registration point at 40 and the rect at
  // 48, and further on the
  // origin mode at 120, the origin point as floats at 124 and the scale mode
  // at 152:
  const view = getView(data)
  // Without scaling (4), around an origin point (2), the member shows its
  // size of the movie around that point. Other modes stretch the movie:
  const isUnscaledAtPoint = view.getInt32(152) === 4 && view.getInt32(120) === 2
  const [top, left, bottom, right] = [48, 52, 56, 60].map(offset =>
    view.getInt32(offset)
  )
  return {
    rect: [left, top, right, bottom],
    movieRect: [left, top, right, bottom],
    scale: 100,
    scaleMode: scaleModes[view.getInt32(152)],
    directToStage: !!view.getInt32(32),
    clickMode: 'opaque',
    width: right - left,
    height: bottom - top,
    regPoint: [view.getInt32(44), view.getInt32(40)],
    movieRegPoint: [view.getInt32(44), view.getInt32(40)],
    origin: isUnscaledAtPoint
      ? [view.getFloat32(124), view.getFloat32(128)]
      : null
  }
}

// Linked Flash members keep the folder and the name of their file in their
// info, where the others have an XMED child with u32 length, u32 1, u32 SWF
// length, then the SWF:
function readFlashMedia(container, index, items) {
  const media = container.getChild(index, 'XMED')
  if (media) {
    const length = getView(media).getUint32(8)
    const swf = media.subarray(12, 12 + length)
    const signature = readText(swf.subarray(0, 3))
    if (signature === 'FWS' || signature === 'CWS') {
      return { swf }
    } else {
      throw new Error(`Invalid Flash member: '${signature}'.`)
    }
  } else {
    const folder = readPascalString(items[2])
    const separator = folder.includes('\\') ? '\\' : ':'
    return {
      swf: null,
      fileName: `${folder}${separator}${readPascalString(items[3])}`
    }
  }
}

function readStyledText(stxt) {
  // STXT: u32 text offset, u32 text length, u32 style data length, text…
  if (stxt) {
    const view = getView(stxt)
    const offset = view.getUint32(0)
    return readText(stxt.subarray(offset, offset + view.getUint32(4)))
  } else {
    return null
  }
}

// …then u16 run count, and 20 bytes per run: u32 position, u16 line height,
// u16 ascent, u16 font id, u8 style flags, a pad byte, u16 size and the
// colour in 16 bits each:
function readStyleRuns(stxt, fontNames) {
  const view = getView(stxt)
  const start = view.getUint32(0) + view.getUint32(4)
  return Array.from({ length: view.getUint16(start) }, (_, i) => {
    const offset = start + 2 + i * 20
    const style = stxt[offset + 10]
    return {
      position: view.getUint32(offset),
      font: fontNames.get(view.getUint16(offset + 8)),
      size: view.getUint16(offset + 12),
      color: [14, 16, 18].map(at => view.getUint16(offset + at) >> 8),
      bold: !!(style & 1),
      italic: !!(style & 2),
      underline: !!(style & 4)
    }
  })
}

// Fmap names the fonts that text refers to by id: u32 map length, u32 names
// length, then the map, with the entry count at 8 and the entries from 28,
// each a u32 offset into the names that follow the map, u16 platform and u16
// id. Names are a u32 length and the name:
function readFontMap(fmap) {
  const view = getView(fmap)
  const namesStart = 8 + view.getUint32(0)
  return new Map(
    Array.from({ length: view.getUint32(16) }, (_, i) => {
      const offset = 36 + i * 8
      const nameOffset = namesStart + view.getUint32(offset)
      const name = readText(
        fmap.subarray(
          nameOffset + 4,
          nameOffset + 4 + view.getUint32(nameOffset)
        )
      )
      return [view.getUint16(offset + 6), name]
    })
  )
}

function getHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
