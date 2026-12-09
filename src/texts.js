// Text Xtra members keep their text in the XMED child, as the Paige text
// engine serializes it: sections with hex-ASCII headers, holding numbers
// packed as hex-ASCII too. We read the text, its styles and paragraph
// formats, and the box, with the fields of Paige's version 0x40001, which
// all Director 8.5 to MX 2004 movies we know write.

import { readText } from './bytes.js'
import { fontMetrics } from './fontMetrics.js'

export function readRichText(bytes) {
  const sections = readSections(bytes)
  const getSection = key => sections.get(key)?.[0]
  const fonts = readFontNames(getSection(0x0008))
  const styles = readStyles(getSection(0x0006), fonts)
  const formats = readParagraphs(getSection(0x0007))
  // Long text comes in sections of about 4 KB, each from its position on:
  const text = (sections.get(0x0002) ?? [])
    .map(section => readText(readTextBytes(section)))
    .join('')
  const [top, left, bottom, right] = readNumbers(getSection(0x0009))
  // The document header holds the background colour at 30, 16 bits each:
  const bgColor = readNumbers(getSection(0x0000))
    .slice(30, 33)
    .map(value => value >> 8)
  // Styles and paragraph formats run from their positions. Paige ends their
  // runs with one at the end of the text:
  const getRuns = (key, values) =>
    readRuns(getSection(key))
      .filter(({ position }) => position === 0 || position < text.length)
      .map(({ position, index }) => ({ position, ...values[index] }))
  return {
    text,
    runs: getRuns(0x0004, styles),
    paragraphs: getRuns(0x0005, formats),
    rect: [left, top, right, bottom],
    bgColor
  }
}

// Lay out text in lines from the top of the box, each with its baseline and
// the pieces to draw: glyph paths of the font's bitmap strike for its size,
// a piece of text per outline glyph of embedded fonts at other sizes, or text
// in the browser's font. Lines break at returns, wrap at spaces where glyphs
// pass the box, and align in it. Paragraphs have their own formats, and space
// before and after them:
export function layoutText(
  { type, text, runs, paragraphs, rect: [left, , right], wordWrap = true },
  getFont
) {
  // A font's ascent and descent at a size, with its line gap below the text:
  // Director draws embedded fonts with Windows, as external leading, plus a
  // pixel in fields and buttons. Fonts the movie doesn't embed get those of
  // the Mac's system font of its name, or else of Helvetica:
  const leading = ['field', 'button'].includes(type) ? 1 : 0
  const getMetrics = ({ font: name, size }) => {
    const font = getFont(name)
    if (font) {
      const [ascent, descent, lineGap] = [
        font.ascent,
        font.descent,
        font.lineGap
      ].map(value => Math.round(value * size / font.unitsPerEm))
      return [ascent, descent + lineGap + leading]
    } else {
      const [ascent, descent, lineGap] = (
        fontMetrics[name.replace(/ \*$/, '').toLowerCase()] ??
        fontMetrics.helvetica
      ).map(value => Math.round(value * size))
      return [ascent, descent + lineGap]
    }
  }
  const lines = []
  let top = 0
  let position = 0
  for (const paragraph of text.split('\r')) {
    const {
      alignment,
      leftIndent,
      firstIndent,
      fixedLineSpace,
      spaceBefore,
      spaceAfter,
      tabs
    } = getRun(paragraphs, position)
    let start = 0
    top += spaceBefore
    do {
      // Empty lines take their height from the run where they start:
      let [ascent, descent] = getMetrics(getRun(runs, position + start))
      // Paragraphs start at their first indent, from the left indent:
      let x = leftIndent + (start === 0 ? firstIndent : 0)
      let pieces = []
      // The x of each position, for carets and selections:
      let positions = []
      let end = paragraph.length
      // Lines wrap after their last space that fits in the box:
      let wrap = null
      for (let i = start; i < paragraph.length; i++) {
        const char = paragraph[i]
        const run = getRun(runs, position + i)
        const { font: name, size, color } = run
        const font = getFont(name)
        const glyphs = font?.strikes.get(size)
        const outlines = !glyphs && font?.glyphs.size > 0 ? font.glyphs : null
        const [runAscent, runDescent] = getMetrics(run)
        positions.push(x)
        ascent = Math.max(ascent, runAscent)
        descent = Math.max(descent, runDescent)
        if (char === '\t') {
          // Tab stops count from the box, not from the indent:
          x = tabs.find(tab => tab > x) ?? x
        } else if (glyphs || outlines) {
          const code = char.charCodeAt(0)
          const glyph = glyphs?.get(code)
          const advance = glyphs
            ? glyph?.advance ?? 0
            : (outlines.get(code)?.width ?? 0) * size / font.unitsPerEm
          if (
            wordWrap &&
            wrap &&
            char !== ' ' &&
            x + advance > right - left
          ) {
            ;({ end, x } = wrap)
            pieces = pieces.slice(0, wrap.count)
            positions = positions.slice(0, end - start)
            break
          }
          if (glyph?.path) {
            pieces.push({ x, path: glyph.path, color })
          } else if (outlines && char !== ' ') {
            pieces.push({ x, text: char, font: name, size, color })
          }
          x += advance
          if (char === ' ') {
            wrap = { end: i + 1, x, count: pieces.length }
          }
        } else {
          const last = pieces.at(-1)
          if (last?.font === name && last.size === size) {
            last.text += char
          } else {
            pieces.push({ x, text: char, font: name, size, color })
          }
        }
      }
      positions.push(x)
      // A fixed line space puts what it adds above the line:
      const height = fixedLineSpace || ascent + descent
      // Centered lines round down to whole pixels:
      const space = right - left - x
      const offset =
        alignment === 'center'
          ? Math.floor(space / 2)
          : alignment === 'right'
            ? space
            : 0
      lines.push({
        start: position + start,
        end: position + end,
        y: top + height - descent,
        ascent,
        descent,
        width: offset + x,
        positions: positions.map(position => offset + position),
        pieces: pieces.map(piece => ({ ...piece, x: offset + piece.x }))
      })
      top += height
      start = end
    } while (start < paragraph.length)
    top += spaceAfter
    position += paragraph.length + 1
  }
  return { lines, height: top }
}

// Flash fields lay out their variable's text with the font's advances, in
// lines that wrap at the field's width, inside a gutter of 2 pixels. Lines
// have the x of each of their positions, which caret and selection use:
export function layoutFlashField(field, text, font) {
  const { rect, height, align, leftMargin, rightMargin, isWordWrap } = field
  const [left, top, right] = rect
  const scale = height / emSize
  const width = right - left - 4 - leftMargin - rightMargin
  font.indexByCode ??= new Map(font.codes.map((code, index) => [code, index]))
  const getAdvance = char => (
    (font.advances?.[font.indexByCode.get(char.charCodeAt(0))] ?? 0) * scale
  )
  const getWidth = string =>
    [...string].reduce((sum, char) => sum + getAdvance(char), 0)
  // Paragraphs and their positions, then the lines they wrap into:
  const paragraphs = []
  let position = 0
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    paragraphs.push([position, text.slice(position, match.index)])
    position = match.index + match[0].length
  }
  paragraphs.push([position, text.slice(position)])
  const pieces = paragraphs.flatMap(([start, paragraph]) => {
    if (isWordWrap) {
      const wrapped = []
      let current = ''
      let currentStart = start
      for (const word of paragraph.split(/(?<= )/)) {
        if (current && getWidth(current + word.trimEnd()) > width) {
          wrapped.push([currentStart, current])
          currentStart += current.length
          current = word
        } else {
          current += word
        }
      }
      return [...wrapped, [currentStart, current]]
    } else {
      return [[start, paragraph]]
    }
  })
  const ascent = font.ascent * scale
  const descent = font.descent * scale
  const lineHeight = ascent + descent + field.leading
  return pieces.map(([start, string], row) => {
    const lineWidth = getWidth(string)
    let x = (
      left +
      2 +
      leftMargin + (
        align === 'right'
          ? width - lineWidth
          : align === 'center'
            ? (width - lineWidth) / 2
            : 0
      )
    )
    const positions = [x]
    for (const char of string) {
      x += getAdvance(char)
      positions.push(x)
    }
    return {
      start,
      end: start + string.length,
      text: string,
      positions,
      y: top + 2 + ascent + row * lineHeight,
      ascent,
      descent
    }
  })
}

// Flash fonts draw their glyphs on an em square of 1024 twips:
export const emSize = 1024 / 20

// The loc after the text before a character's position, on its baseline:
export function getCharLoc(member, position, getFont) {
  const { lines } = layoutText(
    { ...member, text: member.text.slice(0, position - 1) },
    getFont
  )
  const { width, y } = lines.at(-1)
  return [width, y]
}

// The runs with a style for the text from start to end, in runs of its own:
export function styleRuns({ text, runs }, start, end, style) {
  const positions = new Set([0, start, end, ...runs.map(run => run.position)])
  return [...positions]
    .filter(position => position === 0 || position < text.length)
    .sort((position1, position2) => position1 - position2)
    .map(position => ({
      ...getRun(runs, position),
      position,
      ...(position >= start && position < end ? style : {})
    }))
}

// The run that styles or formats the character at the position:
function getRun(runs, position) {
  return runs.findLast(run => run.position <= position) ?? runs[0]
}

// Each section has a 20 character header: key (4), byte count (8), type (4)
// and count of items (4), all hex:
function readSections(bytes) {
  const sections = new Map()
  let offset = 0
  while (offset + 20 <= bytes.length) {
    const header = readText(bytes.subarray(offset, offset + 20))
    if (/^[0-9A-F]{20}$/.test(header)) {
      const key = parseInt(header.slice(0, 4), 16)
      const length = parseInt(header.slice(4, 12), 16)
      offset += 20
      sections.set(key, [
        ...(sections.get(key) ?? []),
        bytes.subarray(offset, offset + length)
      ])
      offset += length
    } else {
      break
    }
  }
  return sections
}

// Paige packs each number as a control byte and hex digits. A control byte
// with bit 7 repeats the last number, as often as the next byte says when
// bit 6 is set too. Byte blocks start with 0, their hex length and a comma.
function createPacker(bytes = new Uint8Array()) {
  let offset = 0
  let last = 0
  let repeats = 0
  const readHex = () => {
    let digits = ''
    while (/[0-9A-F-]/.test(String.fromCharCode(bytes[offset]))) {
      digits += String.fromCharCode(bytes[offset++])
    }
    return parseInt(digits || '0', 16)
  }
  return {
    get isDone() {
      return repeats === 0 && (offset >= bytes.length || bytes[offset] === 3)
    },

    get isBytes() {
      return bytes[offset] === 0
    },

    read() {
      if (repeats > 0) {
        repeats--
      } else {
        const control = bytes[offset++]
        if (control & 0x80) {
          if (control & 0x40) {
            repeats = bytes[offset++] - 1
          }
        } else {
          last = readHex()
          if ((control & 0x0f) === 1) {
            last &= 0xffff
          }
        }
      }
      return last
    },

    readBytes() {
      offset++
      const length = readHex()
      offset++
      return bytes.subarray(offset, (offset += length))
    },

    skip(count) {
      for (let i = 0; i < count; i++) {
        this.read()
      }
    }
  }
}

function readNumbers(bytes) {
  const packer = createPacker(bytes)
  const numbers = []
  while (!packer.isDone) {
    numbers.push(packer.read())
  }
  return numbers
}

// The text comes as byte blocks:
function readTextBytes(bytes) {
  const packer = createPacker(bytes)
  const blocks = []
  while (packer.isBytes) {
    blocks.push(...packer.readBytes())
  }
  return new Uint8Array(blocks)
}

// Style and paragraph runs: pairs of text position and index:
function readRuns(bytes) {
  const numbers = readNumbers(bytes)
  return Array.from({ length: numbers.length / 2 }, (_, i) => ({
    position: numbers[i * 2],
    index: numbers[i * 2 + 1]
  }))
}

// Each font has two names as Pascal strings in byte blocks, and numbers we
// skip until the next font:
function readFontNames(bytes) {
  const packer = createPacker(bytes)
  const names = []
  while (!packer.isDone) {
    if (packer.isBytes) {
      const name = packer.readBytes()
      packer.readBytes()
      names.push(readText(name.subarray(1, 1 + name[0])))
    } else {
      packer.read()
    }
  }
  return names
}

// The styles, in the order of Paige's `style_info`: font index, style
// number, colours, the point size in 16.16 fixed point and the flags for
// bold, italic and underline:
function readStyles(bytes, fonts) {
  const packer = createPacker(bytes)
  const styles = []
  packer.read() // The count, which some members exceed.
  while (!packer.isDone) {
    const font = fonts[packer.read()]
    packer.skip(8)
    const color = [packer.read(), packer.read(), packer.read()].map(
      value => value >> 8
    )
    packer.skip(5)
    packer.read()
    const size = packer.read() / 65536
    packer.skip(9 + 1 + 1 + 1 + 8)
    const [bold, italic, underline] = [
      packer.read(),
      packer.read(),
      packer.read()
    ]
    packer.skip(29 + 1 + 4 + 1)
    styles.push({
      font,
      size,
      color,
      bold: !!bold,
      italic: !!italic,
      underline: !!underline
    })
  }
  return styles
}

// Paragraph formats, in the order of Paige's `par_info`, with their tab
// stops:
function readParagraphs(bytes) {
  const packer = createPacker(bytes)
  const paragraphs = []
  while (!packer.isDone) {
    const alignment = ['left', 'center', 'right', 'justify'][packer.read()]
    packer.skip(2)
    const leftIndent = packer.read()
    packer.skip(1) // The right indent.
    const firstIndent = packer.read()
    packer.skip(2)
    const fixedLineSpace = packer.read()
    packer.skip(1)
    const spaceBefore = packer.read()
    const spaceAfter = packer.read()
    packer.skip(6 + 1 + 1 + 1 + 8)
    // Tab stops: type, position, leader and refcon:
    const tabs = Array.from({ length: packer.read() }, () => {
      packer.read()
      const position = packer.read()
      packer.skip(2)
      return position
    })
    packer.skip(1 + 1 + 4 + 1 + 9 + 1 + 4 + 1 + 1 + 1)
    paragraphs.push({
      alignment,
      leftIndent,
      firstIndent,
      fixedLineSpace,
      spaceBefore,
      spaceAfter,
      tabs
    })
  }
  return paragraphs
}
