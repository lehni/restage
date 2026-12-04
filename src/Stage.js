import { decodeBitmap } from './bitmaps.js'
import {
  getSpriteBox,
  getSpriteColor,
  getSpriteFlash,
  getSpriteShape
} from './sprites.js'
import { getSegmentsPath } from './swf.js'
import { layoutText } from './texts.js'
import { getShapeBox, getShapePath } from './vectorShapes.js'

const zoom = 1.5

// The stage in the browser: one element per drawn sprite, laid out in the
// movie's own pixels and shown at one and a half times their size, as are its
// cursors.
// Elements are made again only when what their pixels depend on changes, and
// only moved otherwise.
export class Stage {
  constructor(player, element) {
    this.player = player
    this.element = element
    this.nodes = new Map()
    const { stageWidth, stageHeight, stageColor } = player.movie.config
    Object.assign(element.style, {
      position: 'relative',
      // Sprites layer among themselves, negative locZ above the background:
      isolation: 'isolate',
      overflow: 'hidden',
      width: `${stageWidth}px`,
      height: `${stageHeight}px`,
      background: getCssColor(getSpriteColor(player.movie, stageColor)),
      zoom
    })
    this.skippedTypes = new Set()
    this.cursorsByImage = new WeakMap()
  }

  render() {
    const { player, element, nodes } = this
    const { movie } = player
    const drawnChannels = new Set()
    const focusedSprite = player.getFocusedSprite()
    for (const sprite of Object.values(player.sprites)) {
      const member = sprite.getMemberData()
      if (sprite.visible && member) {
        const { state, channel } = sprite
        const isVectorShape = member.xtraName === 'vectorShape'
        const isFlash = member.xtraName === 'flash'
        const isText = member.xtraName === 'text'
        const key = JSON.stringify([
          state.member,
          state.ink,
          state.foreColor,
          state.backColor,
          state.width,
          state.height,
          state.lineSize,
          // Lingo changes vector shapes in place:
          isVectorShape && [
            getShapePath(member),
            member.fillMode,
            member.fillColor,
            member.strokeColor,
            member.strokeWidth
          ],
          isText && [
            member.text,
            member.runs,
            member.rect,
            member.fixedLineSpace,
            member.scrollTop,
            sprite === focusedSprite
          ]
        ])
        let entry = nodes.get(channel)
        if (entry?.key !== key) {
          const node =
            member.type === 'bitmap'
              ? createBitmap(sprite.getImage())
              : member.type === 'shape'
                ? createShape(movie, state, member)
                : isVectorShape
                  ? createVectorShape(member)
                  : isFlash
                    ? createFlash(movie, state)
                    : isText
                      ? createText(
                          movie,
                          state,
                          member,
                          sprite === focusedSprite
                        )
                      : null
          if (!node && !this.skippedTypes.has(member.type)) {
            this.skippedTypes.add(member.type)
            console.warn(`Unsupported sprite member type: '${member.type}'.`)
          }
          entry?.node?.remove()
          if (node) {
            element.append(node)
          }
          entry = { key, node }
          nodes.set(channel, entry)
        }
        if (entry.node) {
          const box = getSpriteBox(movie, state)
          const { left, top, width, height, origin } = box
          const { rotation, flipH, flipV } = box
          Object.assign(entry.node.style, {
            position: 'absolute',
            left: `${left}px`,
            top: `${top}px`,
            width: `${width}px`,
            height: `${height}px`,
            transformOrigin: `${origin[0]}px ${origin[1]}px`,
            transform: `rotate(${rotation}deg) scale(${
              flipH ? -1 : 1
            }, ${
              flipV ? -1 : 1
            })`,
            // Higher locZ draws on top, the channel decides between equals:
            zIndex: state.locZ * 1024 + channel,
            opacity: state.blend / 100
          })
          drawnChannels.add(channel)
        }
      }
    }
    for (const [channel, { node }] of nodes) {
      if (!drawnChannels.has(channel)) {
        node?.remove()
        nodes.delete(channel)
      }
    }
    const { cursor } = player
    element.style.cursor =
      typeof cursor === 'string' ? cursor : this.getBitmapCursor(cursor)
  }

  // Bitmap cursors become CSS image cursors, made once per image and mask:
  getBitmapCursor({ image, mask }) {
    let entry = this.cursorsByImage.get(image)
    if (entry?.mask !== mask) {
      entry = { mask, css: createCursor(this.player.movie, image, mask) }
      this.cursorsByImage.set(image, entry)
    }
    return entry.css
  }
}

// Black mask pixels show the cursor's own, white ones the stage. Without a
// mask, the cursor's black pixels mask it:
function createCursor(movie, image, mask) {
  const { width, height, rgba } = decodeBitmap(movie, image)
  const { rgba: maskRgba } = mask ? decodeBitmap(movie, mask) : { rgba }
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i + 3] = maskRgba[i] === 0 ? 255 : 0
  }
  const canvas = document.createElement('canvas')
  canvas.width = width * zoom
  canvas.height = height * zoom
  const context = canvas.getContext('2d')
  context.imageSmoothingEnabled = false
  context.drawImage(
    createBitmap({ width, height, rgba }),
    0,
    0,
    canvas.width,
    canvas.height
  )
  const [x, y] = image.regPoint
  return `url(${canvas.toDataURL()}) ${x * zoom} ${y * zoom}, auto`
}

function createBitmap({ width, height, rgba }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  if (rgba.length) {
    canvas.getContext('2d').putImageData(new ImageData(rgba, width), 0, 0)
  }
  canvas.style.imageRendering = 'pixelated'
  return canvas
}

// Reverse ink (2) inverts what lies below where the shape draws black:
function createShape(movie, sprite, { isFilled }) {
  const { tag, geometry } = getSpriteShape(movie, sprite)
  const isReversed = sprite.ink === 2
  const foreColor = getSpriteColor(movie, sprite.foreColor)
  const color = getCssColor(
    isReversed ? foreColor.map(value => 255 - value) : foreColor
  )
  const { width, height, lineSize } = sprite
  const svg = createSvgElement('svg', { viewBox: `0 0 ${width} ${height}` })
  svg.append(
    createSvgElement(tag, {
      ...geometry,
      'fill': isFilled ? color : 'none',
      'stroke': lineSize ? color : 'none',
      'stroke-width': lineSize,
      // Lines cover their end pixels too:
      'stroke-linecap': 'square'
    })
  )
  if (isReversed) {
    svg.style.mixBlendMode = 'difference'
  }
  return svg
}

// Vector shapes draw in vertex space, the box around them as the view box:
function createVectorShape(member) {
  const { fillMode, fillColor, strokeColor, strokeWidth } = member
  const [left, top, right, bottom] = getShapeBox(member)
  const svg = createSvgElement('svg', {
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    preserveAspectRatio: 'none'
  })
  svg.append(
    createSvgElement('path', {
      'd': getShapePath(member),
      'fill': fillMode === 'none' ? 'none' : getCssColor(fillColor),
      'stroke': strokeWidth ? getCssColor(strokeColor) : 'none',
      'stroke-width': strokeWidth
    })
  )
  return svg
}

// Flash movies draw their shapes over the member's rect, stretched to the box:
function createFlash(movie, sprite) {
  const { rect, shapes } = getSpriteFlash(movie, sprite)
  const [left, top, right, bottom] = rect
  const svg = createSvgElement('svg', {
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    preserveAspectRatio: 'none'
  })
  for (const { fills, lines } of shapes) {
    for (const { color, segments } of fills) {
      svg.append(
        createSvgElement('path', {
          'd': getSegmentsPath(segments),
          'fill': getCssColor(color),
          'fill-opacity': color[3] ?? 1,
          'fill-rule': 'evenodd'
        })
      )
    }
    for (const { color, width, segments } of lines) {
      svg.append(
        createSvgElement('path', {
          'd': getSegmentsPath(segments),
          'fill': 'none',
          'stroke': getCssColor(color),
          'stroke-opacity': color[3] ?? 1,
          'stroke-width': width,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      )
    }
  }
  return svg
}

// Text draws in its box, scrolled by `scrollTop`: glyphs of embedded fonts
// as pixel paths, other fonts as the browser has them, without the asterisk
// Director gives embedded fonts:
function createText(movie, sprite, member, isFocused) {
  const [left, top, right, bottom] = member.rect
  const scrollTop = member.scrollTop ?? 0
  const svg = createSvgElement('svg', {
    viewBox: `0 ${scrollTop} ${right - left} ${bottom - top}`
  })
  // Copy ink paints the member's background:
  if (sprite.ink === 0) {
    svg.append(
      createSvgElement('rect', {
        y: scrollTop,
        width: right - left,
        height: bottom - top,
        fill: getCssColor(member.bgColor)
      })
    )
  }
  const { lines } = layoutText(member, name => movie.getFont(name))
  for (const { y, pieces } of lines) {
    for (const { x, path, text, font, size, color } of pieces) {
      svg.append(
        path
          ? createSvgElement('path', {
              d: path,
              transform: `translate(${x} ${y})`,
              fill: getCssColor(color)
            })
          : Object.assign(
              createSvgElement('text', {
                x,
                y,
                'font-family': font.replace(/ \*$/, ''),
                'font-size': size,
                'fill': getCssColor(color)
              }),
              { textContent: text }
            )
      )
    }
  }
  // The focused field blinks its caret after the text:
  if (isFocused) {
    // As tall as the font, not the line space:
    const { y, ascent, descent, width } = lines.at(-1)
    const caret = createSvgElement('rect', {
      x: width,
      y: y - ascent,
      width: 1,
      height: ascent + descent,
      fill: getCssColor(member.runs[0].color)
    })
    caret.append(
      createSvgElement('animate', {
        attributeName: 'visibility',
        values: 'visible;hidden',
        dur: '1s',
        calcMode: 'discrete',
        repeatCount: 'indefinite'
      })
    )
    svg.append(caret)
  }
  return svg
}

function createSvgElement(tag, attributes) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value)
  }
  return element
}

function getCssColor([red, green, blue]) {
  return `rgb(${red} ${green} ${blue})`
}
