import { decodeBitmap } from './bitmaps.js'
import { getPalette } from './palettes.js'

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
// and ink applied. Inks other than copy (0) and background transparent (36)
// draw as copy for now.
export function getSpriteImage(movie, sprite) {
  const member = getMember(movie, sprite)
  const image = decodeBitmap(movie, member)
  const { rgba } = image
  const foreColor = getSpriteColor(movie, sprite.foreColor)
  const backColor = getSpriteColor(movie, sprite.backColor)
  for (let i = 0; i < rgba.length; i += 4) {
    // 1-bit bitmaps draw their black pixels in the fore colour and their white
    // ones in the back colour:
    if (member.depth === 1) {
      rgba.set(rgba[i] ? backColor : foreColor, i)
    }
    if (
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

// The sprite's rectangle on stage before its flips and rotation, which turn it
// around its registration point (origin, relative to the rectangle). Only
// bitmaps stretch to the score's size, flip and rotate; QuickDraw shapes fill
// the score's rectangle as they are.
export function getSpriteBox(movie, sprite) {
  const member = getMember(movie, sprite)
  const { loc, width, height, stretch, rotation, flipH, flipV } = sprite
  if (member.type === 'bitmap') {
    const scaleX = stretch ? width / member.width : 1
    const scaleY = stretch ? height / member.height : 1
    const origin = [member.regPoint[0] * scaleX, member.regPoint[1] * scaleY]
    return {
      left: loc[0] - origin[0],
      top: loc[1] - origin[1],
      width: member.width * scaleX,
      height: member.height * scaleY,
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
  const [y1, y2] = lineDirection === 6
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

function getMember(movie, { member }) {
  return movie.getMember(member.slot, member.castLib)
}
