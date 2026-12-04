import { decodeBitmap } from './bitmaps.js'
import { getPalette } from './palettes.js'
import { getShapeSize } from './vectorShapes.js'
import { readSwf } from './swf.js'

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
// and the greys between them in between. Matte (8) clears the white around
// the image, background transparent (36) every pixel in the back colour.
// Other inks draw as copy for now.
export function getSpriteImage(movie, sprite) {
  const member = getMember(movie, sprite)
  const image = decodeBitmap(movie, member)
  const { rgba } = image
  const matte = sprite.ink === 8 && getMatte(image)
  const foreColor = getSpriteColor(movie, sprite.foreColor)
  const backColor = getSpriteColor(movie, sprite.backColor)
  const isColored = getIsColored(foreColor, backColor)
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

// A Flash sprite's shapes in its member's pixels, coloured like deep bitmaps.
// Only the shapes draw, so the movie's background stays transparent, as with
// matte ink:
export function getSpriteFlash(movie, sprite) {
  const { rect, shapes } = readSwf(getMember(movie, sprite).swf)
  const foreColor = getSpriteColor(movie, sprite.foreColor)
  const backColor = getSpriteColor(movie, sprite.backColor)
  const getColor = color =>
    getIsColored(foreColor, backColor)
      ? color.map((value, j) =>
          j < 3 ? tint(value, foreColor[j], backColor[j]) : value
        )
      : color
  return {
    rect,
    shapes: shapes.map(({ fills, lines }) => ({
      fills: fills.map(fill => ({ ...fill, color: getColor(fill.color) })),
      lines: lines.map(line => ({ ...line, color: getColor(line.color) }))
    }))
  }
}

// The sprite's rectangle on stage before its flips and rotation, which turn it
// around its registration point (origin, relative to the rectangle). Only
// bitmaps, Flash movies and vector shapes stretch to the score's size, flip
// and rotate; QuickDraw shapes fill the score's rectangle as they are. Text
// sprites take their member's box, from the top left:
export function getSpriteBox(movie, sprite) {
  const member = getMember(movie, sprite)
  const { loc, width, height, rotation, flipH, flipV } = sprite
  const isText = member.xtraName === 'text'
  const size =
    member.type === 'bitmap' || member.xtraName === 'flash'
      ? member
      : member.xtraName === 'vectorShape'
        ? getShapeSize(member)
        : isText
          ? getTextSize(member)
          : null
  if (size) {
    const stretch = sprite.stretch && !isText
    const scaleX = stretch ? width / size.width : 1
    const scaleY = stretch ? height / size.height : 1
    const origin = [size.regPoint[0] * scaleX, size.regPoint[1] * scaleY]
    return {
      left: loc[0] - origin[0],
      top: loc[1] - origin[1],
      width: size.width * scaleX,
      height: size.height * scaleY,
      origin,
      rotation,
      flipH,
      flipV
    }
  } else {
    return {
      left: loc[0],
      top: loc[1],
      width,
      height,
      origin: [0, 0],
      rotation: 0,
      flipH: false,
      flipV: false
    }
  }
}

// Black draws in the fore colour, white in the back colour:
function getIsColored(foreColor, backColor) {
  return (
    foreColor.some(value => value !== 0) ||
    backColor.some(value => value !== 255)
  )
}

function tint(value, fore, back) {
  return Math.round(fore + (back - fore) * value / 255)
}

function getTextSize({ rect: [left, top, right, bottom] }) {
  return { width: right - left, height: bottom - top, regPoint: [0, 0] }
}

// A shape sprite as an SVG element and its geometry within the sprite's box.
// Director draws lines inside the rectangle, so we inset them by half their
// width:
export function getSpriteShape(movie, sprite) {
  const { shapeType, lineDirection } = getMember(movie, sprite)
  const { width, height, lineSize } = sprite
  const inset = lineSize / 2
  const rect = {
    x: inset,
    y: inset,
    width: width - lineSize,
    height: height - lineSize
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
        cx: width / 2,
        cy: height / 2,
        rx: width / 2 - inset,
        ry: height / 2 - inset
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
