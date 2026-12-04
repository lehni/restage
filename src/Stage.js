import { getSpriteBox, getSpriteColor, getSpriteShape } from './sprites.js'

// The stage in the browser: one element per drawn sprite, laid out in the
// movie's own pixels and shown at twice their size. Elements are made again
// only when what their pixels depend on changes, and only moved otherwise.
export class Stage {
  constructor(player, element) {
    this.player = player
    this.element = element
    this.nodes = new Map()
    const { stageWidth, stageHeight, stageColor } = player.movie.config
    Object.assign(element.style, {
      position: 'relative',
      overflow: 'hidden',
      width: `${stageWidth}px`,
      height: `${stageHeight}px`,
      background: getCssColor(getSpriteColor(player.movie, stageColor)),
      zoom: 2
    })
    this.skippedTypes = new Set()
  }

  render() {
    const { player, element, nodes } = this
    const { movie } = player
    const drawnChannels = new Set()
    for (const sprite of Object.values(player.sprites)) {
      const member = sprite.getMemberData()
      if (sprite.visible && member) {
        const { state, channel } = sprite
        const key = JSON.stringify([
          state.member,
          state.ink,
          state.foreColor,
          state.backColor,
          state.width,
          state.height,
          state.lineSize
        ])
        let entry = nodes.get(channel)
        if (entry?.key !== key) {
          const node =
            member.type === 'bitmap'
              ? createBitmap(sprite.getImage())
              : member.type === 'shape'
                ? createShape(movie, state, member)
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
    element.style.cursor = player.cursor
  }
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

function createShape(movie, sprite, { isFilled }) {
  const { tag, geometry } = getSpriteShape(movie, sprite)
  const color = getCssColor(getSpriteColor(movie, sprite.foreColor))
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
