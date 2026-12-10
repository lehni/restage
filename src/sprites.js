import { decodeBitmap } from './bitmaps.js'
import { getPalette } from './palettes.js'
import { getShapeSize } from './vectorShapes.js'
import { multiplyMatrices } from './matrix.js'
import { layoutText } from './texts.js'

// Score colours are RGB, or indexes into the movie's default palette:
export function getSpriteColor(movie, color) {
  if (Array.isArray(color)) {
    return color
  } else {
    const palette = getPalette(movie, movie.config.defaultPalette)
    return [...palette.subarray(color * 3, color * 3 + 3)]
  }
}

// A bitmap sprite's pixels at its member's size, with the sprite's colours
// and ink applied: black draws in the fore colour, white in the back colour
// and the greys between them bit by bit. Matte (8) clears the white around
// the image, background transparent (36) every pixel in the back colour,
// which deep bitmaps hold uncoloured, as Fever's screen clears its brushes'
// grey. Other inks draw as copy for now.
export function getSpriteImage(movie, sprite) {
  const member = getMember(movie, sprite)
  const image = decodeBitmap(movie, member)
  const { rgba } = image
  const matte = sprite.ink === 8 && getMatte(image)
  const foreColor = getSpriteColor(movie, sprite.foreColor)
  const backColor = getSpriteColor(movie, sprite.backColor)
  const isColored = (
    !(member.depth > 8 && sprite.ink === 36) &&
    getIsColored(foreColor, backColor)
  )
  for (let i = 0; i < rgba.length; i += 4) {
    if (member.depth === 1) {
      rgba.set(rgba[i] ? backColor : foreColor, i)
    } else if (isColored) {
      for (let j = 0; j < 3; j++) {
        rgba[i + j] = tint(rgba[i + j], foreColor[j], backColor[j])
      }
    }
    if (
      matte && matte[i / 4] ||
      sprite.ink === 36 &&
      rgba[i] === backColor[0] &&
      rgba[i + 1] === backColor[1] &&
      rgba[i + 2] === backColor[2]
    ) {
      rgba[i + 3] = 0
    }
  }
  return image
}

// How the colours of Flash and vector shape sprites change: a fore colour
// other than black multiplies them, and so does the back colour. Vectorama's
// white items and drawings take their colours this way, with rgb(1, 1, 1) for
// black, and Lego Font Creator greys its selected bricks. Only a Flash movie's
// shapes draw, so its background stays transparent, as with matte ink:
export function getSpriteTint(movie, sprite) {
  const foreColor = getSpriteColor(movie, sprite.foreColor)
  const backColor = getSpriteColor(movie, sprite.backColor)
  const factors = (
    foreColor.some(value => value > 0) ? foreColor : [255, 255, 255]
  ).map((value, j) => value * backColor[j] / 255 / 255)
  return factors.some(factor => factor !== 1)
    ? color =>
        color.map((value, j) =>
          j < 3 ? Math.round(value * factors[j]) : value
        )
    : color => color
}

// The part of its movie a Flash member shows: its own size around its origin
// point, or the whole movie, stretched, and more or less of it by its scale:
export function getFlashRect(member, flash) {
  const { origin, scale } = member
  const [left, top, right, bottom] = flash.movie.rect
  const [x, y] = origin ?? [(left + right) / 2, (top + bottom) / 2]
  const [width, height] = (
    origin ? [member.width, member.height] : [right - left, bottom - top]
  ).map(value => value * 100 / scale)
  return [x - width / 2, y - height / 2, x + width / 2, y + height / 2]
}

// The part of a member's rect that its sprite's box shows by its scale mode:
// all of it stretched, all of it within the box (#showAll), as much as fills
// the box (#noBorder), or at the member's own size (#noScale), centred, as
// Director 8.5 shows Flash movies and vector shapes:
export function getViewRect(rect, size, box, scaleMode) {
  const [left, top, right, bottom] = rect
  const [scaleX, scaleY] = [
    box.width / (right - left),
    box.height / (bottom - top)
  ]
  const scale =
    scaleMode === 'showAll'
      ? Math.min(scaleX, scaleY)
      : scaleMode === 'noBorder'
        ? Math.max(scaleX, scaleY)
        : scaleMode === 'noScale'
          ? size.width / (right - left)
          : null
  if (scale) {
    const [x, y] = [(left + right) / 2, (top + bottom) / 2]
    const [width, height] = [box.width / scale, box.height / scale]
    return [x - width / 2, y - height / 2, x + width / 2, y + height / 2]
  } else {
    return rect
  }
}

// Bitmaps, Flash movies and film loops have a size and a registration point
// of their own, which sprites stretch:
export function hasOwnSize(member) {
  return (
    member.type === 'bitmap' ||
    member.type === 'filmLoop' ||
    member.xtraName === 'flash'
  )
}

// The sprite's box, and the matrix that places it on stage, turned around its
// registration point by its rotation, skew and flips. Only members with a
// size of their own and vector shapes stretch to the score's size, flip,
// rotate and skew; QuickDraw shapes fill the score's rectangle as they are.
// Text sprites take their member's box, from the top left:
export function getSpriteBox(movie, sprite) {
  const member = getMember(movie, sprite)
  const { loc, width, height, rotation, skew, flipH, flipV } = sprite
  const isText = isTextMember(member)
  const size = hasOwnSize(member)
    ? member
    : member.xtraName === 'vectorShape'
      ? getShapeSize(member)
      : isText
        ? getTextSize(movie, member)
        : null
  if (size) {
    const stretch = sprite.stretch && !isText
    const scaleX = stretch ? width / size.width : 1
    const scaleY = stretch ? height / size.height : 1
    // Director places stretched sprites on whole pixels:
    const [originX, originY] = [
      Math.round(size.regPoint[0] * scaleX),
      Math.round(size.regPoint[1] * scaleY)
    ]
    // Skew turns the vertical edges, so 180° turns the sprite upside down:
    const angle = rotation * Math.PI / 180
    const skewAngle = (skew ?? 0) * Math.PI / 180
    const flipX = flipH ? -1 : 1
    const flipY = flipV ? -1 : 1
    const turn = multiplyMatrices(
      [
        Math.cos(angle),
        Math.sin(angle),
        -Math.sin(angle),
        Math.cos(angle),
        0,
        0
      ],
      [
        flipX,
        0,
        -Math.sin(skewAngle) * flipY,
        Math.cos(skewAngle) * flipY,
        0,
        0
      ]
    )
    return {
      width: size.width * scaleX,
      height: size.height * scaleY,
      matrix: multiplyMatrices(
        [...turn.slice(0, 4), loc[0], loc[1]],
        [1, 0, 0, 1, -originX, -originY]
      )
    }
  } else {
    return { width, height, matrix: [1, 0, 0, 1, loc[0], loc[1]] }
  }
}

// Black draws in the fore colour, white in the back colour:
function getIsColored(foreColor, backColor) {
  return (
    foreColor.some(value => value !== 0) ||
    backColor.some(value => value !== 255)
  )
}

// Colour bit by bit, as QuickDraw did: set bits take the back colour's, clear
// ones the fore colour's:
function tint(value, fore, back) {
  return (value & back) | (~value & fore & 0xff)
}

// Text, fields and buttons lay out their text in their member's rect:
export function isTextMember(member) {
  return member.xtraName === 'text' || ['field', 'button'].includes(member.type)
}

// Checkboxes and radio buttons draw their box to the left of their text, and
// their text a pixel lower than fields do:
export function getButtonOffset({ buttonType }) {
  return ['checkBox', 'radioButton'].includes(buttonType) ? [16, 1] : [0, 0]
}

// Fields frame their text with their border and margin, of which Director
// adds only half above and below:
export function getTextInset({ border = 0, margin = 0 }) {
  return [border + margin, border + Math.floor(margin / 2)]
}

// Fields draw their frame around their box, and their shadow below and to the
// right of it:
function getTextSize(movie, member) {
  const { boxDropShadow = 0 } = member
  const [width, height] = getTextBox(movie, member)
  const [insetX, insetY] = getTextInset(member)
  const [buttonX, buttonY] = getButtonOffset(member)
  return {
    width: width + insetX * 2 + boxDropShadow + buttonX,
    height: height + insetY * 2 + boxDropShadow + buttonY,
    regPoint: [0, 0]
  }
}

// The box text draws in. Measured in Director 8.5, #adjust fields make it as
// high as their text, and so do buttons, which have no other box type:
export function getTextBox(movie, member) {
  const [left, top, right, bottom] = member.rect
  return [
    right - left,
    isAdjustedText(member)
      ? layoutText(member, name => movie.getFont(name)).height
      : bottom - top
  ]
}

export function isAdjustedText({ boxType }) {
  return boxType === 'adjust'
}

// A shape sprite as an SVG element and its geometry within the sprite's box.
// Director draws lines inside the rectangle, so we inset them by half their
// width:
export function getSpriteShape(movie, sprite) {
  const { shapeType, lineDirection } = getMember(movie, sprite)
  const { width, height, lineSize } = sprite
  const inset = lineSize / 2
  // Shapes too small for their lines draw nothing, as frames that Lingo drags
  // open from a point:
  const rect = {
    x: inset,
    y: inset,
    width: Math.max(0, width - lineSize),
    height: Math.max(0, height - lineSize)
  }
  // Line direction 6 runs from the bottom left to the top right:
  const [y1, y2] =
    lineDirection === 6
      ? [height - inset, inset]
      : [inset, height - inset]
  return {
    rect: { tag: 'rect', geometry: rect },
    roundRect: { tag: 'rect', geometry: { ...rect, rx: 8 } },
    oval: {
      tag: 'ellipse',
      geometry: {
        cx: rect.x + rect.width / 2,
        cy: rect.y + rect.height / 2,
        rx: rect.width / 2,
        ry: rect.height / 2
      }
    },
    line: {
      tag: 'line',
      geometry: { x1: inset, y1, x2: width - inset, y2 }
    }
  }[shapeType]
}

// The white pixels joined to the image's edge, as a flag per pixel:
function getMatte({ width, height, rgba }) {
  const matte = new Uint8Array(width * height)
  const isWhite = index => (
    rgba[index * 4] === 255 &&
    rgba[index * 4 + 1] === 255 &&
    rgba[index * 4 + 2] === 255 &&
    rgba[index * 4 + 3] !== 0
  )
  const stack = []
  const visit = (x, y) => {
    const index = y * width + x
    if (
      x >= 0 &&
      x < width &&
      y >= 0 &&
      y < height &&
      !matte[index] &&
      isWhite(index)
    ) {
      matte[index] = 1
      stack.push(index)
    }
  }
  for (let x = 0; x < width; x++) {
    visit(x, 0)
    visit(x, height - 1)
  }
  for (let y = 0; y < height; y++) {
    visit(0, y)
    visit(width - 1, y)
  }
  while (stack.length) {
    const index = stack.pop()
    const x = index % width
    const y = (index - x) / width
    visit(x - 1, y)
    visit(x + 1, y)
    visit(x, y - 1)
    visit(x, y + 1)
  }
  return matte
}

function getMember(movie, { member }) {
  return movie.getMember(member.slot, member.castLib)
}
