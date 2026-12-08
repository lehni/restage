import { decodeBitmap } from './bitmaps.js'
import { paintStage } from './paintStage.js'
import { multiplyMatrices } from './matrix.js'
import {
  getButtonOffset,
  getFlashRect,
  getSpriteBox,
  getSpriteColor,
  getSpriteShape,
  getSpriteTint,
  getTextInset,
  getViewRect,
  isTextMember
} from './sprites.js'
import { writeFont } from './opentype.js'
import { getSegmentsPath } from './swf.js'
import { emSize, layoutFlashField, layoutText } from './texts.js'
import {
  getFieldSelection,
  getLine,
  getRange,
  getSelectionRects
} from './editing.js'
import { getShapeBox, getShapePath, getShapeSize } from './vectorShapes.js'

// The stage in the browser: one element per drawn sprite, laid out in the
// movie's own pixels and shown zoomed, as are its cursors.
// Elements are made again only when what their pixels depend on changes, and
// only moved otherwise.
export class Stage {
  constructor(player, element, { zoom = 1.5 } = {}) {
    this.player = player
    this.element = element
    this.zoom = zoom
    this.nodes = new Map()
    const { stageWidth, stageHeight, stageColor } = player.movie.config
    Object.assign(element.style, {
      position: 'relative',
      // Sprites layer among themselves, negative locZ above the background:
      isolation: 'isolate',
      overflow: 'hidden',
      // Dragging on the stage moves sprites, not a text selection:
      userSelect: 'none',
      width: `${stageWidth}px`,
      height: `${stageHeight}px`,
      background: getCssColor(getSpriteColor(player.movie, stageColor)),
      zoom
    })
    this.skippedTypes = new Set()
    this.cursorsByImage = new WeakMap()
    // Embedded fonts draw at sizes without a strike in their outlines, under
    // their member names. Text drawn before they load redraws once they do:
    for (const { name, font } of player.movie.members) {
      if (font?.glyphs.size > 0) {
        document.fonts.add(new FontFace(name, writeFont(font, name)))
      }
    }
  }

  render() {
    const { player, element, nodes } = this
    const { movie } = player
    const drawnChannels = new Set()
    const focusedSprite = player.getFocusedSprite()
    for (const sprite of Object.values(player.sprites)) {
      if (sprite.visible && sprite.getMemberData()) {
        const { state, channel } = sprite
        const isFocused = sprite === focusedSprite
        const key = getSpriteKey(sprite, isFocused)
        let entry = nodes.get(channel)
        if (entry?.key !== key) {
          const node = this.createNode(sprite, isFocused)
          entry?.node?.remove()
          if (node) {
            element.append(node)
          }
          entry = { key, node }
          nodes.set(channel, entry)
        }
        if (entry.node) {
          // Higher locZ draws on top, the channel decides between equals,
          // and sprites drawn directly to the stage over all others:
          placeNode(
            entry.node,
            getSpriteBox(movie, state),
            (sprite.directToStage ? 2 ** 30 : 0) + state.locZ * 1024 + channel,
            state.blend
          )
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

  createNode(sprite, isFocused) {
    const { movie } = this.player
    const { state } = sprite
    const member = sprite.getMemberData()
    // Flash movies and vector shapes show the part of them their scale mode
    // fits into the sprite's box:
    const getView = (rect, size) =>
      getViewRect(
        rect,
        size,
        getSpriteBox(movie, state),
        state.scaleMode ?? member.scaleMode
      )
    const node =
      member.type === 'bitmap'
        ? createBitmap(sprite.getImage())
        : member.type === 'shape'
          ? createShape(movie, state, member)
          : member.type === 'filmLoop'
            ? this.createFilmLoop(sprite)
            : member.xtraName === 'vectorShape'
              ? createVectorShape(
                  member,
                  getView(getShapeBox(member), getShapeSize(member)),
                  getSpriteTint(movie, state)
                )
              : member.xtraName === 'flash'
                ? createFlash(
                    sprite.getFlash(),
                    getView(getFlashRect(member, sprite.getFlash()), member),
                    // Drawn directly to the stage, they ignore their ink:
                    sprite.directToStage ? 0 : state.ink,
                    getSpriteTint(movie, state)
                  )
                : isTextMember(member)
                  ? createText(movie, state, member, isFocused)
                  : null
    if (!node && !this.skippedTypes.has(member.type)) {
      this.skippedTypes.add(member.type)
      console.warn(`Unsupported sprite member type: '${member.type}'.`)
    }
    return node
  }

  // The stage as Lingo reads it, as last rendered, at its own size:
  capture() {
    const { stageWidth, stageHeight, stageColor } = this.player.movie.config
    const canvas = document.createElement('canvas')
    canvas.width = stageWidth
    canvas.height = stageHeight
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.fillStyle = getCssColor(
      getSpriteColor(this.player.movie, stageColor)
    )
    context.fillRect(0, 0, stageWidth, stageHeight)
    paintStage(
      context,
      [...this.nodes.values()].map(({ node }) => node).filter(Boolean)
    )
    const { data } = context.getImageData(0, 0, stageWidth, stageHeight)
    return { width: stageWidth, height: stageHeight, rgba: data }
  }

  // Film loops draw their sprites within their rect, in their channels' order:
  createFilmLoop(sprite) {
    const { movie } = this.player
    const [left, top] = sprite.getMemberData().rect
    const element = document.createElement('div')
    for (const child of sprite.getFilmLoopSprites()) {
      const node =
        child.visible && child.getMemberData()
          ? this.createNode(child, false)
          : null
      if (node) {
        const box = getSpriteBox(movie, child.state)
        placeNode(
          node,
          {
            ...box,
            matrix: multiplyMatrices([1, 0, 0, 1, -left, -top], box.matrix)
          },
          child.channel,
          child.state.blend
        )
        element.append(node)
      }
    }
    return element
  }

  // Bitmap cursors become CSS image cursors, made once per image and mask:
  getBitmapCursor({ image, mask }) {
    let entry = this.cursorsByImage.get(image)
    if (entry?.mask !== mask) {
      entry = {
        mask,
        css: createCursor(this.player.movie, image, mask, this.zoom)
      }
      this.cursorsByImage.set(image, entry)
    }
    return entry.css
  }
}

// A Flash movie on its own, as the Flash plugin showed it in a page, with the
// hand over its buttons. It's drawn again whenever it changes:
export class FlashStage {
  constructor(flash, element, { zoom = 1 } = {}) {
    this.flash = flash
    this.element = element
    this.version = null
    const [left, top, right, bottom] = flash.movie.rect
    Object.assign(element.style, {
      position: 'relative',
      overflow: 'hidden',
      width: `${right - left}px`,
      height: `${bottom - top}px`,
      zoom
    })
  }

  render() {
    const { flash, element } = this
    if (flash.version !== this.version) {
      this.version = flash.version
      const svg = createFlash(flash, flash.movie.rect, 0, color => color)
      Object.assign(svg.style, { width: '100%', height: '100%' })
      element.replaceChildren(svg)
    }
    element.style.cursor =
      flash.hoveredButton || flash.pressedButton ? 'pointer' : 'default'
  }
}

// Black mask pixels show the cursor's own, white ones the stage. Without a
// mask, the cursor's black pixels mask it:
function createCursor(movie, image, mask, zoom) {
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

// What a sprite's node depends on, other than where it is:
function getSpriteKey(sprite, isFocused) {
  const { state } = sprite
  const member = sprite.getMemberData()
  return JSON.stringify([
    state.member,
    state.ink,
    state.foreColor,
    state.backColor,
    state.width,
    state.height,
    state.lineSize,
    state.scaleMode,
    member.scaleMode,
    sprite.directToStage,
    // Lingo gives bitmaps new images:
    member.imageVersion,
    // Lingo changes vector shapes in place:
    member.xtraName === 'vectorShape' && [
      getShapePath(member),
      member.fillMode,
      member.fillColor,
      member.strokeColor,
      member.strokeWidth
    ],
    // Flash movies play and change on their own:
    member.xtraName === 'flash' && sprite.getFlash().version,
    isTextMember(member) && [
      member.text,
      member.hilite,
      member.runs,
      member.bgColor,
      member.rect,
      member.paragraphs,
      member.scrollTop,
      member.wordWrap,
      member.border,
      member.margin,
      member.boxDropShadow,
      member.selection,
      isFocused
    ],
    // Lingo tells film loops' sprites to change:
    member.type === 'filmLoop' &&
    sprite.getFilmLoopSprites().map(child => [
      child.visible && child.getMemberData() && getSpriteKey(child, false),
      child.state.loc
    ])
  ])
}

// Place a sprite's node in its box, by the box's matrix:
function placeNode(node, box, zIndex, blend) {
  const { width, height, matrix } = box
  // Painting the stage into a canvas places the node the same way:
  node.placement = { box, zIndex, blend }
  Object.assign(node.style, {
    position: 'absolute',
    left: 0,
    top: 0,
    width: `${width}px`,
    height: `${height}px`,
    transformOrigin: '0 0',
    transform: `matrix(${matrix.join(', ')})`,
    zIndex,
    opacity: blend / 100
  })
}

// Vector shapes draw in vertex space, the part of the box around them that
// their sprite shows as the view box.
// Like Flash, they draw thinner strokes a pixel wide, as Vectorama's 0.1
// pixel connector lines show, and take the sprite's tint:
function createVectorShape(member, rect, tint) {
  const { fillMode, fillColor, strokeColor, strokeWidth } = member
  const [left, top, right, bottom] = rect
  const svg = createSvgElement('svg', {
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    preserveAspectRatio: 'none'
  })
  svg.append(
    createSvgElement('path', {
      'd': getShapePath(member),
      'fill': fillMode === 'none' ? 'none' : getCssColor(tint(fillColor)),
      'stroke': strokeWidth ? getCssColor(tint(strokeColor)) : 'none',
      'stroke-width': Math.max(strokeWidth, 1),
      // Director draws vector shapes as Flash does, with round ends and joins:
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    })
  )
  return svg
}

// Flash movies draw their display lists over the part of the movie shown,
// stretched to the box, on their background with copy ink. Colours go through
// the clips' colour transforms, then the tint:
function createFlash(flash, rect, ink, tint) {
  const { background } = flash.movie
  const [left, top, right, bottom] = rect
  const svg = createSvgElement('svg', {
    viewBox: `${left} ${top} ${right - left} ${bottom - top}`,
    preserveAspectRatio: 'none'
  })
  if (ink === 0 && background) {
    svg.append(
      createSvgElement('rect', {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        fill: getCssColor(tint(background))
      })
    )
  }
  // Each draws at the scale its clips put it at, for Flash's strokes, with the
  // characters of its clip's movie:
  const drawCharacter = (character, clip, getColor, scale, selection) => {
    const type = character?.type
    const { characters } = clip.movie
    return type === 'shape'
      ? drawFlashShape(character, characters, getColor, scale)
      : type === 'sprite'
        ? drawClip(clip, getColor, scale)
        : type === 'text'
          ? drawFlashText(character, characters, getColor)
          : type === 'editText'
            ? drawFlashField(character, clip, characters, getColor, selection)
            : []
  }
  const drawItem = (node, { matrix, colorTransform }, getColor, scale) => {
    const [a, b, c, d] = matrix
    const group = createSvgElement('g', {
      transform: `matrix(${matrix.join(' ')})`
    })
    group.append(
      ...node(
        colorTransform
          ? color => getColor(transformColor(color, colorTransform))
          : getColor,
        scale * Math.sqrt(Math.abs(a * d - b * c))
      )
    )
    return group
  }
  // Sprites draw their own clips, everything else is drawn in its clip.
  // Masks draw in white as SVG masks of the items above them, up to their clip
  // depth:
  const drawClip = (clip, getColor, scale) => {
    const nodes = []
    let mask = null
    const items = [...clip.items]
      .filter(([, item]) => item.isVisible)
      .sort(([depth1], [depth2]) => depth1 - depth2)
    for (const [depth, item] of items) {
      const draw = getColor =>
        drawItem(
          (getColor, scale) =>
            item.character?.type === 'button'
              ? drawButton(item, clip, getColor, scale)
              : drawCharacter(
                  item.character,
                  item.clip ?? clip,
                  getColor,
                  scale,
                  item === flash.focusedField?.item ? flash.selection : null
                ),
          item,
          getColor,
          scale
        )
      if (depth > mask?.clipDepth) {
        mask = null
      }
      if (item.clipDepth) {
        const id = `flash-mask-${++idCount}`
        const element = createSvgElement('mask', {
          id,
          maskUnits: 'userSpaceOnUse',
          x: -8192,
          y: -8192,
          width: 16384,
          height: 16384
        })
        element.append(draw(() => [255, 255, 255, 1]))
        mask = {
          clipDepth: item.clipDepth,
          group: createSvgElement('g', { mask: `url(#${id})` })
        }
        nodes.push(element, mask.group)
      } else if (mask) {
        mask.group.append(draw(getColor))
      } else {
        nodes.push(draw(getColor))
      }
    }
    return nodes
  }
  // Buttons show the records of their state, with that state's sprites:
  const drawButton = ({ stateRecords, stateClips }, clip, getColor, scale) =>
    stateRecords
      .toSorted((record1, record2) => record1.depth - record2.depth)
      .map(record =>
        drawItem(
          (getColor, scale) =>
            drawCharacter(
              clip.movie.characters.get(record.id),
              stateClips.get(record) ?? clip,
              getColor,
              scale
            ),
          record,
          getColor,
          scale
        )
      )
  svg.append(...drawClip(flash.root, tint, 1))
  return svg
}

// Flash draws strokes at least a pixel wide, however far they are scaled down
// or squashed, so thinner ones become pixel-wide lines that don't scale:
function drawFlashShape({ fills, lines }, characters, getColor, scale) {
  return [
    ...fills.flatMap(({ color, gradient, bitmap, segments }) => {
      const d = getSegmentsPath(segments)
      const paint = gradient
        ? createGradient(gradient, getColor)
        : bitmap
          ? createBitmapPattern(bitmap, characters.get(bitmap.id))
          : null
      if (paint) {
        return [
          paint,
          createSvgElement('path', {
            d,
            'fill': `url(#${paint.id})`,
            'fill-rule': 'evenodd'
          })
        ]
      } else {
        const fill = getColor(color)
        return [
          createSvgElement('path', {
            d,
            'fill': getCssColor(fill),
            'fill-opacity': fill[3],
            'fill-rule': 'evenodd'
          })
        ]
      }
    }),
    ...lines.map(({ color, width, segments }) => {
      const stroke = getColor(color)
      return createSvgElement('path', {
        'd': getSegmentsPath(segments),
        'fill': 'none',
        'stroke': getCssColor(stroke),
        'stroke-opacity': stroke[3],
        ...(
          width * scale < 1
            ? { 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }
            : { 'stroke-width': width }
        ),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      })
    })
  ]
}

// Gradients span Flash's square from -819.2 to 819.2 pixels, placed by their
// matrix. SVG refers to them by ids, which each gets anew:
// Gradients and masks need ids, unique in the page:
let idCount = 0

function createGradient({ type, matrix, stops }, getColor) {
  const gradient = createSvgElement(
    type === 'linear' ? 'linearGradient' : 'radialGradient',
    {
      id: `flash-gradient-${++idCount}`,
      gradientUnits: 'userSpaceOnUse',
      gradientTransform: `matrix(${matrix.join(' ')})`,
      ...(
        type === 'linear'
          ? { x1: -819.2, y1: 0, x2: 819.2, y2: 0 }
          : { cx: 0, cy: 0, r: 819.2 }
      )
    }
  )
  gradient.append(
    ...stops.map(({ ratio, color }) => {
      const stop = getColor(color)
      return createSvgElement('stop', {
        'offset': ratio,
        'stop-color': getCssColor(stop),
        'stop-opacity': stop[3]
      })
    })
  )
  return gradient
}

// Bitmap fills repeat their bitmap, which their matrix places from its pixels
// into the shape's twips. Each bitmap becomes an image once, which keeps its
// canvas for painting the stage:
const bitmapImages = new WeakMap()

function createBitmapPattern({ matrix: [a, b, c, d, x, y] }, bitmap) {
  const { width, height } = bitmap
  if (!bitmapImages.has(bitmap)) {
    const canvas = createBitmap(bitmap)
    bitmapImages.set(bitmap, { canvas, url: canvas.toDataURL() })
  }
  const { canvas, url } = bitmapImages.get(bitmap)
  const pattern = createSvgElement('pattern', {
    id: `flash-bitmap-${++idCount}`,
    patternUnits: 'userSpaceOnUse',
    width,
    height,
    patternTransform: `matrix(${
      [a / 20, b / 20, c / 20, d / 20, x, y].join(' ')
    })`
  })
  const image = createSvgElement('image', { href: url, width, height })
  image.source = canvas
  pattern.append(image)
  return pattern
}

// Static text places glyphs by their recorded advances:
function drawFlashText({ matrix, records }, characters, getColor) {
  const group = createSvgElement('g', {
    transform: `matrix(${matrix.join(' ')})`
  })
  for (const { fontId, color, height, x, y, glyphs } of records) {
    const font = characters.get(fontId)
    let left = x
    for (const { index, advance } of glyphs) {
      group.append(drawGlyph(font, index, left, y, height, getColor(color)))
      left += advance
    }
  }
  return [group]
}

// Text fields show their variable, and the focused one its selection and
// its caret:
function drawFlashField(field, clip, characters, getColor, selection) {
  const font = characters.get(field.fontId)
  const { height, color } = field
  const text = String(clip.getVariable(field.variable) ?? '')
  const lines = layoutFlashField(field, text, font)
  const textColor = getColor(color)
  const [left, , right] = field.rect
  const bounds = [left + 2, right - 2]
  // Selections draw a block in the text's colour and their glyphs inverted,
  // rather than inverting what's behind them, as that may be another sprite:
  const [start, end] = selection ? getRange(selection) : [0, 0]
  const nodes = getSelectionRects(lines, [start, end], bounds).map(rect =>
    createSvgElement('rect', { ...rect, fill: getCssColor(textColor) })
  )
  for (const { text, positions, y, start: lineStart } of lines) {
    ;[...text].forEach((char, i) => {
      const index = font.indexByCode.get(char.charCodeAt(0))
      const position = lineStart + i
      const isSelected = position >= start && position < end
      if (index !== undefined) {
        nodes.push(
          drawGlyph(
            font,
            index,
            positions[i],
            y,
            height,
            isSelected ? invertColor(textColor) : textColor
          )
        )
      }
    })
  }
  if (selection && start === end) {
    nodes.push(...drawSelection(lines, selection, textColor, bounds))
  }
  return nodes
}

function invertColor([red, green, blue, alpha]) {
  return [255 - red, 255 - green, 255 - blue, alpha]
}

function drawGlyph(font, index, x, y, height, color) {
  return createSvgElement('path', {
    'd': getSegmentsPath(font.glyphs[index]),
    'transform': `translate(${x} ${y}) scale(${height / emSize})`,
    'fill': getCssColor(color),
    'fill-opacity': color[3] ?? 1
  })
}

function transformColor(color, { multiply, add }) {
  return color.map((value, i) =>
    i < 3
      ? Math.max(0, Math.min(255, value * multiply[i] + add[i]))
      : Math.max(0, Math.min(1, value * multiply[3] + add[3] / 255))
  )
}

// Text draws in its box, scrolled by `scrollTop`: glyphs of embedded fonts
// as pixel paths or in their outlines, other fonts as the browser has them,
// without the asterisk Director gives embedded fonts:
function createText(movie, sprite, member, isFocused) {
  const {
    rect: [left, top, right, bottom],
    scrollTop = 0,
    border = 0,
    boxDropShadow: shadow = 0,
    selection
  } = member
  const width = right - left
  const height = bottom - top
  // Fields frame their text with a border and a margin, and drop a shadow.
  // Checkboxes and radio buttons draw their box to the left of the text:
  const [insetX, insetY] = getTextInset(member)
  const [buttonX, buttonY] = getButtonOffset(member)
  const boxWidth = width + insetX * 2 + buttonX
  const boxHeight = height + insetY * 2 + buttonY
  // Director draws a checkbox's box past a rect lower than it:
  const svg = createSvgElement('svg', {
    viewBox: `0 0 ${boxWidth + shadow} ${boxHeight + shadow}`,
    overflow: 'visible'
  })
  if (shadow) {
    svg.append(
      createSvgElement('rect', {
        x: shadow,
        y: shadow,
        width: boxWidth,
        height: boxHeight
      })
    )
  }
  // Copy ink paints the member's background:
  if (sprite.ink === 0) {
    svg.append(
      createSvgElement('rect', {
        width: boxWidth,
        height: boxHeight,
        fill: getCssColor(member.bgColor)
      })
    )
  }
  if (border) {
    svg.append(
      createSvgElement('rect', {
        'x': border / 2,
        'y': border / 2,
        'width': boxWidth - border,
        'height': boxHeight - border,
        'fill': 'none',
        'stroke': 'black',
        'stroke-width': border
      })
    )
  }
  if (buttonX) {
    svg.append(createButtonBox(member))
  }
  // The text scrolls in its box, which clips it:
  const box = createSvgElement('svg', {
    x: insetX + buttonX,
    y: insetY + buttonY,
    width,
    height,
    viewBox: `0 ${scrollTop} ${width} ${height}`
  })
  svg.append(box)
  const { lines } = layoutText(member, name => movie.getFont(name))
  for (const { y, pieces } of lines) {
    for (const { x, path, text, font, size, color } of pieces) {
      box.append(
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
                'font-family': movie.getFont(font)
                  ? `"${font}"`
                  : font.replace(/ \*$/, ''),
                'font-size': size,
                'fill': getCssColor(color)
              }),
              { textContent: text }
            )
      )
    }
  }
  // Hilited text inverts, and the focused field shows its selection, or the
  // one it starts with:
  const [start, end] = (
    selection ??
    (isFocused ? getFieldSelection(member) : [0, 0])
  )
  if (isFocused || start !== end) {
    const { color } = member.runs[0]
    box.append(...drawSelection(lines, [start, end], color, [0, width]))
  }
  return svg
}

// A checkbox is a square that a cross checks, a radio button a circle that a
// dot checks, 12 pixels wide and 2 below the top, whatever the text's size:
function createButtonBox({ buttonType, hilite }) {
  const group = createSvgElement('g', {
    fill: 'white',
    stroke: 'black',
    transform: 'translate(0 2)'
  })
  if (buttonType === 'checkBox') {
    group.append(
      createSvgElement('rect', { x: 0.5, y: 0.5, width: 11, height: 11 })
    )
    if (hilite) {
      group.append(createSvgElement('path', { d: 'M1 1L11 11M11 1L1 11' }))
    }
  } else {
    group.append(createSvgElement('circle', { cx: 6, cy: 6, r: 5.5 }))
    if (hilite) {
      group.append(
        createSvgElement('circle', { cx: 6, cy: 6, r: 2.5, fill: 'black' })
      )
    }
  }
  return group
}

// Selections invert their text, to the box's edges on lines they continue
// past. Empty ones show the caret instead, as tall as the font, not the line
// space:
function drawSelection(lines, selection, color, [left, right]) {
  const [start, end] = getRange(selection)
  if (start === end) {
    const line = getLine(lines, end)
    const { y, ascent, descent } = line
    const x = line.positions[end - line.start]
    return [createCaret(x, y - ascent, ascent + descent, color)]
  } else {
    const rects = getSelectionRects(lines, [start, end], [left, right], true)
    return rects.map(rect =>
      createSvgElement('rect', {
        ...rect,
        fill: 'white',
        style: 'mix-blend-mode: difference'
      })
    )
  }
}

function createCaret(x, y, height, color) {
  const caret = createSvgElement('rect', {
    x,
    y,
    width: 1,
    height,
    fill: getCssColor(color)
  })
  // Blink on the page's clock, as fields that redraw while they play would
  // start their blinks anew:
  const blink = caret.animate(
    [
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.5 },
      { opacity: 0, offset: 0.5 },
      { opacity: 0, offset: 1 }
    ],
    { duration: 1000, iterations: Infinity }
  )
  blink.startTime = 0
  return caret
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
