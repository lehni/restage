import { getView, readText } from './bytes.js'

// The score's main channels come first in each frame, 48 bytes each, followed
// by 48 bytes per sprite channel:
const mainChannelsLength = 288

// A movie's score, or a film loop's, from its frames' and labels' data:
export class Score {
  constructor(bytes, labels) {
    this.channelCount = 0
    this.labels = []
    this.spans = []
    this.frames = []
    if (bytes) {
      this.readFrames(bytes)
    }
    if (labels) {
      this.readLabels(labels)
    }
  }

  // Recording gives the sprites it adds one-frame spans of their own, so
  // entering the frame begins them:
  addSpan(channel, frame) {
    const id = Math.max(0, ...this.spans.map(span => span.id)) + 1
    this.spans.push({
      id,
      channel,
      startFrame: frame,
      endFrame: frame,
      behaviors: []
    })
    return id
  }

  // Lingo's `the score` and film loops' `media` hand out scores as copies:
  clone() {
    return Object.assign(new Score(), structuredClone({ ...this }))
  }

  readFrames(bytes) {
    // Score data is big-endian, also in XFIR movies. A list of entries holds
    // the frame data first, then three entries per sprite span:
    const view = getView(bytes)
    const listStart = view.getUint32(8)
    const indexStart = listStart + 12
    const dataStart = indexStart + view.getUint32(listStart + 4) * 4
    const getEntry = index =>
      bytes.subarray(
        dataStart + view.getUint32(indexStart + index * 4),
        dataStart + view.getUint32(indexStart + index * 4 + 4)
      )

    // A span's entries hold its frame range, then its behaviours, each with
    // an entry of parameters as Lingo source:
    const spansById = new Map()
    const readSpan = (id, channel) => {
      if (!spansById.has(id)) {
        const range = getView(getEntry(id))
        const behaviors = getView(getEntry(id + 1))
        spansById.set(id, {
          id,
          channel,
          startFrame: range.getUint32(0),
          endFrame: range.getUint32(4),
          behaviors: Array.from(
            { length: behaviors.byteLength / 8 },
            (_, i) => {
              const parameters = behaviors.getUint32(i * 8 + 4)
              return {
                member: readMemberRef(behaviors, i * 8),
                parameters: parameters
                  ? readText(getEntry(parameters)).replace(/\0+$/, '')
                  : null
              }
            }
          )
        })
      }
      return id
    }

    const frameData = getEntry(0)
    const frameView = getView(frameData)
    const framesLength = frameView.getUint32(0)
    this.channelCount = frameView.getUint16(18)
    // Each frame only writes the bytes that changed since the previous one,
    // into blocks of channel bytes that carry over from frame to frame:
    const channels = new Uint8Array(mainChannelsLength + 48 * this.channelCount)
    const channelView = getView(channels)
    let offset = 20
    while (offset < framesLength && frameView.getUint16(offset)) {
      const end = offset + frameView.getUint16(offset)
      offset += 2
      while (offset < end) {
        const length = frameView.getUint16(offset)
        const start = frameView.getUint16(offset + 2)
        offset += 4
        channels.set(frameData.subarray(offset, offset + length), start)
        offset += length
      }
      this.frames.push(this.readFrame(channelView, readSpan))
    }
    this.spans = [...spansById.values()].sort((a, b) => a.id - b.id)
  }

  readLabels(bytes) {
    // A count, then pairs of frame and text offset, one more than labels, so
    // each text runs to the next offset. A '\r' starts a comment:
    const view = getView(bytes)
    const count = view.getUint16(0)
    const textStart = 2 + (count + 1) * 4
    this.labels = Array.from({ length: count }, (_, i) => ({
      frame: view.getUint16(2 + i * 4),
      name: readText(
        bytes.subarray(
          textStart + view.getUint16(4 + i * 4),
          textStart + view.getUint16(8 + i * 4)
        )
      ).split('\r')[0]
    }))
  }

  readFrame(view, readSpan) {
    const script = readMemberRef(view, 0)
    const palette = readMemberRef(view, 240)
    const sprites = []
    for (let channel = 1; channel <= this.channelCount; channel++) {
      const offset = mainChannelsLength + 48 * (channel - 1)
      const member = readMemberRef(view, offset + 4)
      if (member) {
        const ink = view.getUint8(offset + 1)
        const colorCode = view.getUint8(offset + 20)
        const thickness = view.getUint8(offset + 22)
        sprites.push({
          channel,
          span: readSpan(view.getUint32(offset + 8), channel),
          member,
          // 16, a sprite of a cast member, in all of the corpus:
          type: view.getUint8(offset),
          ink: ink & 0x3f,
          trails: !!(ink & 0x40),
          stretch: !!(ink & 0x80),
          foreColor: readColor(view, offset + 2, colorCode & 0x10),
          backColor: readColor(view, offset + 3, colorCode & 0x20),
          loc: [view.getInt16(offset + 14), view.getInt16(offset + 12)],
          width: view.getInt16(offset + 18),
          height: view.getInt16(offset + 16),
          blend:
            thickness & 0x10
              ? Math.round((255 - view.getUint8(offset + 21)) * 100 / 255)
              : 100,
          // Stored plus one, 1 being no line:
          lineSize: Math.max((thickness & 0x0f) - 1, 0),
          flipH: !!(thickness & 0x20),
          flipV: !!(thickness & 0x40),
          tweened: !!(thickness & 0x80),
          editable: !!(colorCode & 0x40),
          moveable: !!(colorCode & 0x80),
          // Angles are stored in hundredths of a degree:
          rotation: view.getInt32(offset + 28) / 100,
          skew: view.getInt32(offset + 32) / 100
        })
      }
    }
    return {
      script: (
        script && { member: script, span: readSpan(view.getUint32(4), 0) }
      ),
      // The tempo channel starts with its span:
      tempo: view.getUint8(53),
      transition: readMemberRef(view, 96),
      sounds: [readMemberRef(view, 192), readMemberRef(view, 144)],
      // Built-in palettes have negative ids, stored as they are:
      palette: palette && { castLib: palette.castLib, id: palette.slot },
      sprites
    }
  }
}

// Write a score without frames, in the format and with the channels of the
// one it empties: a list of three entries, the frame data with only its
// header, an empty list of spans, and nothing after it:
export function writeEmptyScore(bytes) {
  const view = getView(bytes)
  const listStart = view.getUint32(8)
  const dataStart = listStart + 12 + view.getUint32(listStart + 4) * 4
  const result = new Uint8Array(listStart + 12 + 4 * 4 + 20 + 4)
  const resultView = getView(result)
  result.set(bytes.subarray(0, listStart))
  resultView.setUint32(0, result.length)
  // Three entries, four offsets and 24 bytes of data, then the offsets:
  for (const [i, value] of [3, 4, 24, 0, 20, 24, 24].entries()) {
    resultView.setUint32(listStart + i * 4, value)
  }
  // The frame data's header holds its length, the header's, the frame
  // count, and the format and channels to keep:
  const frameStart = listStart + 12 + 16
  result.set(bytes.subarray(dataStart, dataStart + 20), frameStart)
  resultView.setUint32(frameStart, 20)
  resultView.setUint32(frameStart + 8, 0)
  return result
}

// The frames that recording adds to empty scores:
export function createFrame() {
  return {
    script: null,
    tempo: 0,
    transition: null,
    sounds: [null, null],
    palette: null,
    sprites: []
  }
}

function readMemberRef(view, offset) {
  const slot = view.getInt16(offset + 2)
  return slot ? { castLib: view.getInt16(offset), slot } : null
}

function readColor(view, offset, isRgb) {
  // Colours are palette indexes, or RGB with the red in the index byte:
  return isRgb
    ? [
        view.getUint8(offset),
        view.getUint8(offset + 22),
        view.getUint8(offset + 24)
      ]
    : view.getUint8(offset)
}
