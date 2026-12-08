// Paint the stage's nodes into a canvas, so Lingo can read the stage's
// pixels in the same handler. Nodes are what the stage shows: canvases for
// bitmaps, divs for film loops and SVG for everything else, placed in their
// boxes as `placeNode()` notes in `node.placement`:
export function paintStage(context, nodes) {
  for (const node of sortByPlacement(nodes)) {
    paintPlacedNode(context, node)
  }
}

function paintPlacedNode(context, node) {
  const { box, blend } = node.placement
  const { width, height, matrix } = box
  context.save()
  context.transform(...matrix)
  context.globalAlpha *= blend / 100
  // Reverse ink inverts what lies below:
  if (node.style.mixBlendMode === 'difference') {
    context.globalCompositeOperation = 'difference'
  }
  paintNode(context, node, width, height)
  context.restore()
}

function paintNode(context, node, width, height) {
  const tag = node.localName
  if (tag === 'canvas') {
    // Empty bitmaps draw nothing, and canvases can't draw them:
    if (node.width && node.height) {
      context.imageSmoothingEnabled = false
      context.drawImage(node, 0, 0, width, height)
    }
  } else if (tag === 'div') {
    paintStage(context, node.children)
  } else if (tag === 'svg') {
    // Sprites show only their box, as the page clips their SVG:
    if (node.getAttribute('overflow') !== 'visible') {
      context.beginPath()
      context.rect(0, 0, width, height)
      context.clip()
    }
    paintViewBox(context, node, width, height, node)
  } else {
    throw new Error(`Unsupported stage element: '${tag}'.`)
  }
}

// Definitions (masks, gradients, patterns) only paint where they're used:
const definitionTags = ['mask', 'linearGradient', 'radialGradient', 'pattern']

function paintChildren(context, element, root) {
  for (const child of element.children) {
    if (!definitionTags.includes(child.localName)) {
      paintElement(context, child, root)
    }
  }
}

function paintElement(context, element, root) {
  context.save()
  const matrix = getMatrix(element.transform)
  if (matrix) {
    context.transform(
      matrix.a,
      matrix.b,
      matrix.c,
      matrix.d,
      matrix.e,
      matrix.f
    )
  }
  const tag = element.localName
  if (tag === 'svg') {
    // Nested boxes, as fields scroll their text in, clip what they show:
    const get = name => Number(element.getAttribute(name) ?? 0)
    const width = get('width')
    const height = get('height')
    context.translate(get('x'), get('y'))
    context.beginPath()
    context.rect(0, 0, width, height)
    context.clip()
    paintViewBox(context, element, width, height, root)
  } else if (tag === 'g') {
    const mask = getReference(root, element.getAttribute('mask'))
    if (mask) {
      paintMasked(context, element, mask, root)
    } else {
      paintChildren(context, element, root)
    }
  } else if (tag === 'text') {
    context.font = `${element.getAttribute('font-size')}px ${
      element.getAttribute('font-family')
    }`
    context.fillStyle = element.getAttribute('fill')
    context.fillText(
      element.textContent,
      Number(element.getAttribute('x')),
      Number(element.getAttribute('y'))
    )
  } else {
    paintShape(context, element, getPath(element), root)
  }
  context.restore()
}

function paintViewBox(context, svg, width, height, root) {
  const { x, y, width: viewWidth, height: viewHeight } = svg.viewBox.baseVal
  context.scale(width / viewWidth, height / viewHeight)
  context.translate(-x, -y)
  paintChildren(context, svg, root)
}

// Masks paint white where their group shows, so the group paints into a layer
// of its own that keeps only what the mask covers:
function paintMasked(context, group, mask, root) {
  const { canvas } = context
  const transform = context.getTransform()
  const createLayer = () => {
    const layer = new OffscreenCanvas(canvas.width, canvas.height)
    const layerContext = layer.getContext('2d')
    layerContext.setTransform(transform)
    return layerContext
  }
  const content = createLayer()
  paintChildren(content, group, root)
  const shape = createLayer()
  paintChildren(shape, mask, root)
  content.resetTransform()
  content.globalCompositeOperation = 'destination-in'
  content.drawImage(shape.canvas, 0, 0)
  context.resetTransform()
  context.drawImage(content.canvas, 0, 0)
}

function paintShape(context, element, path, root) {
  const get = name => element.getAttribute(name)
  const fill = get('fill') ?? 'black'
  const stroke = get('stroke') ?? 'none'
  if (fill !== 'none') {
    context.save()
    context.globalAlpha *= Number(get('fill-opacity') ?? 1)
    const paint = getReference(root, fill)
    const rule = get('fill-rule') === 'evenodd' ? 'evenodd' : 'nonzero'
    if (paint?.localName === 'pattern') {
      context.fillStyle = createPattern(context, paint)
      context.fill(path, rule)
    } else if (paint) {
      // Canvas gradients have no transform of their own, so the path goes
      // into the gradient's space instead:
      const matrix = getMatrix(paint.gradientTransform)
      const transformed = new Path2D()
      transformed.addPath(path, matrix.inverse())
      context.transform(
        matrix.a,
        matrix.b,
        matrix.c,
        matrix.d,
        matrix.e,
        matrix.f
      )
      context.fillStyle = createGradient(context, paint)
      context.fill(transformed, rule)
    } else {
      context.fillStyle = fill
      context.fill(path, rule)
    }
    context.restore()
  }
  if (stroke !== 'none') {
    context.save()
    context.globalAlpha *= Number(get('stroke-opacity') ?? 1)
    context.strokeStyle = stroke
    context.lineWidth = Number(get('stroke-width') ?? 1)
    context.lineCap = get('stroke-linecap') ?? 'butt'
    context.lineJoin = get('stroke-linejoin') ?? 'miter'
    if (get('vector-effect') === 'non-scaling-stroke') {
      // Strokes that don't scale are as wide on the canvas as they say:
      const transformed = new Path2D()
      transformed.addPath(path, context.getTransform())
      context.resetTransform()
      context.stroke(transformed)
    } else {
      context.stroke(path)
    }
    context.restore()
  }
}

function getPath(element) {
  const get = name => Number(element.getAttribute(name) ?? 0)
  const tag = element.localName
  const path = new Path2D()
  if (tag === 'path') {
    path.addPath(new Path2D(element.getAttribute('d')))
  } else if (tag === 'rect') {
    path.roundRect(get('x'), get('y'), get('width'), get('height'), get('rx'))
  } else if (tag === 'ellipse') {
    path.ellipse(get('cx'), get('cy'), get('rx'), get('ry'), 0, 0, 2 * Math.PI)
  } else if (tag === 'line') {
    path.moveTo(get('x1'), get('y1'))
    path.lineTo(get('x2'), get('y2'))
  } else {
    throw new Error(`Unsupported stage element: '${tag}'.`)
  }
  return path
}

function createGradient(context, element) {
  const get = name => Number(element.getAttribute(name))
  const gradient =
    element.localName === 'linearGradient'
      ? context.createLinearGradient(get('x1'), get('y1'), get('x2'), get('y2'))
      : context.createRadialGradient(
          get('cx'),
          get('cy'),
          0,
          get('cx'),
          get('cy'),
          get('r')
        )
  for (const stop of element.children) {
    const color = stop.getAttribute('stop-color')
    const opacity = Number(stop.getAttribute('stop-opacity') ?? 1)
    gradient.addColorStop(
      Number(stop.getAttribute('offset')),
      color.replace(/\)$/, ` / ${opacity})`)
    )
  }
  return gradient
}

// Bitmap patterns keep the canvas their image was made from:
function createPattern(context, element) {
  const pattern = context.createPattern(
    element.firstElementChild.source,
    'repeat'
  )
  pattern.setTransform(getMatrix(element.patternTransform))
  return pattern
}

function getReference(root, value) {
  const id = value?.match(/^url\(#(.*)\)$/)?.[1]
  return id ? root.querySelector(`#${CSS.escape(id)}`) : null
}

function getMatrix(transform) {
  const matrix = transform?.baseVal.consolidate()?.matrix
  return matrix ? DOMMatrix.fromMatrix(matrix) : null
}

function sortByPlacement(nodes) {
  return [...nodes]
    .filter(node => node.placement)
    .sort((node1, node2) => node1.placement.zIndex - node2.placement.zIndex)
}
