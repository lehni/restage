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
import { readVectorShape } from './vectorShapes.js'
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
      source: readText(items[0]).replaceAll('\r', '\n')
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

  // Film loops are scores of their own, their rect around their sprites with
  // the registration point in its centre. Their sprites name members of the
  // loop's own cast library as -1:
  filmLoop({ container, index, spec, castLib }) {
    const rect = readRect(getView(spec), 0)
    const [left, top, right, bottom] = rect
    const width = right - left
    const height = bottom - top
    const score = new Score(container.getChild(index, 'SCVW'))
    for (const { sprites } of score.frames) {
      for (const { member } of sprites) {
        if (member.castLib === -1) {
          member.castLib = castLib
        }
      }
    }
    return {
      rect,
      width,
      height,
      regPoint: [Math.floor(width / 2), Math.floor(height / 2)],
      score
    }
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
      // Bit 0x20 of byte 22 centres the registration point, whatever is stored:
      regPoint:
        spec[22] & 0x20
          ? [Math.floor(width / 2), Math.floor(height / 2)]
          : [view.getInt16(20), view.getInt16(18)],
      depth: spec.length > 23 ? spec[23] : 1,
      palette:
        spec.length >= 28
          ? { castLib: view.getInt16(24), id: getPaletteId(view.getInt16(26)) }
          : null
    }
  },

  field: decodeText,
  text: decodeText,

  xtra({ container, index, spec }) {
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
        swf: readFlashMovie(container, index)
      }),
      ...(xtraName === 'vectorShape' &&
        readVectorShape(spec.subarray(4 + length))),
      ...(xtraName === 'text' && {
        ...readRichText(container.getChild(index, 'XMED')),
        // The text xtra's own data follows its length:
        editable: !!view.getUint32(8 + length)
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
    scale: 100,
    clickMode: 'opaque'
  }
}

// Flash members scale their movie's rect in percent:
export function scaleFlash(member) {
  const [left, top, right, bottom] = member.movieRect.map(
    value => Math.round(value * member.scale / 100)
  )
  member.rect = [left, top, right, bottom]
  member.width = right - left
  member.height = bottom - top
}

function readFlashSpec(data) {
  // u32 length, 'FLSH', u32 length, then the member's properties as i32s,
  // with the registration point at 40 and the rect at 48:
  const view = getView(data)
  const [top, left, bottom, right] = [48, 52, 56, 60].map(offset =>
    view.getInt32(offset)
  )
  return {
    rect: [left, top, right, bottom],
    movieRect: [left, top, right, bottom],
    scale: 100,
    clickMode: 'opaque',
    width: right - left,
    height: bottom - top,
    regPoint: [view.getInt32(44), view.getInt32(40)]
  }
}

function readFlashMovie(container, index) {
  // The XMED child holds u32 length, u32 1, u32 SWF length, then the SWF:
  const media = container.getChild(index, 'XMED')
  const view = getView(media)
  const length = view.getUint32(8)
  const swf = media.subarray(12, 12 + length)
  const signature = readText(swf.subarray(0, 3))
  if (signature === 'FWS' || signature === 'CWS') {
    return swf
  } else {
    throw new Error(`Invalid Flash member: '${signature}'.`)
  }
}

function readStyledText(stxt) {
  // STXT: u32 text offset, u32 text length, u32 style data length, text…
  if (stxt) {
    const view = getView(stxt)
    const offset = view.getUint32(0)
    return readText(stxt.subarray(offset, offset + view.getUint32(4)))
      .replaceAll('\r', '\n')
  } else {
    return null
  }
}

function getHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
