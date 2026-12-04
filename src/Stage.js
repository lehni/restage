import {
  getSpriteBox,
  getSpriteColor,
  getSpriteImage,
  getSpriteShape
} from './sprites.js'

// The stage in the browser: one element per sprite, in channel order, laid
// out in the movie's own pixels and shown at twice their size.
export class Stage {
  constructor(movie, element) {
    this.movie = movie
    this.element = element
    const { stageWidth, stageHeight, stageColor } = movie.config
    Object.assign(element.style, {
      position: 'relative',
      overflow: 'hidden',
      width: `${stageWidth}px`,
      height: `${stageHeight}px`,
      background: getCssColor(getSpriteColor(movie, stageColor)),
      zoom: 2
    })
    this.skippedTypes = new Set()
  }

  drawFrame(number) {
    const { movie, element } = this
    element.replaceChildren()
    for (const sprite of movie.score.frames[number - 1].sprites) {
      const { slot, castLib } = sprite.member
      const { type } = movie.getMember(slot, castLib)
      const box = getSpriteBox(movie, sprite)
      const node = type === 'bitmap'
        ? createBitmap(movie, sprite)
        : type === 'shape'
          ? createShape(movie, sprite)
          : null
      if (node) {
        const { left, top, width, height, origin, rotation, flipH, flipV } = box
        Object.assign(node.style, {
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
          })`
        })
        element.append(node)
      } else if (!this.skippedTypes.has(type)) {
        this.skippedTypes.add(type)
        console.warn(`Unsupported sprite member type: '${type}'.`)
      }
    }
  }
}

function createBitmap(movie, sprite) {
  const { width, height, rgba } = getSpriteImage(movie, sprite)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  if (rgba.length) {
    canvas.getContext('2d').putImageData(new ImageData(rgba, width), 0, 0)
  }
  canvas.style.imageRendering = 'pixelated'
  return canvas
}

function createShape(movie, sprite) {
  const { isFilled } = movie.getMember(
    sprite.member.slot,
    sprite.member.castLib
  )
  const { tag, geometry } = getSpriteShape(movie, sprite)
  const color = getCssColor(getSpriteColor(movie, sprite.foreColor))
  const { width, height, lineSize } = sprite
  const svg = createSvgElement('svg', { viewBox: `0 0 ${width} ${height}` })
  svg.append(createSvgElement(tag, {
    ...geometry,
    fill: isFilled ? color : 'none',
    stroke: lineSize ? color : 'none',
    'stroke-width': lineSize,
    // Lines cover their end pixels too:
    'stroke-linecap': 'square'
  }))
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
