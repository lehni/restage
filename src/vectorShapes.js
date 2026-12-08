import { getView, readText } from './bytes.js'

// Vector shape members, as the Vector Shape Xtra saves them: after the xtra's
// name, a length, 'FLSH' and the length again, 39 fields of 4 bytes, then
// typed values: the four colours and the vertex list. Positions are in vertex
// space, where the member keeps its origin, the point that sits at the
// sprite's loc. The vertex list holds 'newCurve' where a new curve starts, as
// Lingo's [#newCurve].

const fillModes = ['none', 'solid', 'gradient']

// How Flash members and vector shapes fit into their sprites, by the numbers
// their files store:
export const scaleModes = [
  'showAll',
  'noBorder',
  'exactFit',
  'autoSize',
  'noScale'
]

export function readVectorShape(bytes) {
  const view = getView(bytes)
  const field = index => view.getInt32(12 + index * 4)
  const reader = { view, bytes, offset: 12 + 39 * 4, symbols: [] }
  const [strokeColor, fillColor, bgColor, endColor] = [0, 1, 2, 3].map(
    // Empty shapes can leave their stroke colour void:
    () => readValue(reader) ?? [0, 0, 0]
  )
  const vertexList = readValue(reader).map(vertex =>
    Array.isArray(vertex)
      ? 'newCurve'
      : Object.fromEntries(
          Object.entries(vertex).map(([key, value]) => [key, value.map(Number)])
        )
  )
  const strokeWidth = view.getFloat32(12 + 31 * 4)
  // Shapes keep the box the editor saved until Lingo changes them, and the
  // saved registration point is relative to it:
  const box = getSavedBox(vertexList, strokeWidth)
  return {
    vertexList,
    box,
    origin: [box[0] + field(4), box[1] + field(3)],
    centerRegPoint: !!field(2),
    directToStage: !!field(1),
    closed: !!field(30),
    strokeWidth,
    fillMode: fillModes[field(32)],
    scaleMode: scaleModes[field(24)],
    strokeColor,
    fillColor,
    bgColor,
    endColor
  }
}

// What `new(#vectorShape)` makes:
export function createVectorShape() {
  return {
    xtraName: 'vectorShape',
    vertexList: [],
    origin: [0, 0],
    centerRegPoint: true,
    closed: false,
    regPointVertex: 0,
    strokeWidth: 1,
    fillMode: 'solid',
    scaleMode: 'autoSize',
    directToStage: false,
    strokeColor: [0, 0, 0],
    fillColor: [255, 255, 255],
    bgColor: [255, 255, 255],
    endColor: [255, 0, 0]
  }
}

// The box around the shape in whole pixels: [left, top, right, bottom]:
export function getShapeBox(member) {
  return member.box ?? getFlashBox(member)
}

// The box's size and the origin within it, as bitmaps have their size and
// registration point:
export function getShapeSize(member) {
  const [left, top, right, bottom] = getShapeBox(member)
  return {
    width: right - left,
    height: bottom - top,
    regPoint: [member.origin[0] - left, member.origin[1] - top]
  }
}

// Change the vertices. An origin at a vertex (`regPointVertex`, from 1) or a
// centred registration point follows them, or else the origin stays where it
// is in vertex space:
export function setVertexList(member, vertexList) {
  member.vertexList = vertexList
  member.box = null
  if (member.regPointVertex > 0) {
    // Lingo empties shapes before it adds their vertices again:
    const vertex = getVertices(vertexList)[member.regPointVertex - 1]?.vertex
    member.origin = vertex ? [...vertex] : member.origin
  } else if (member.centerRegPoint) {
    const [left, top, right, bottom] = getShapeBox(member)
    member.origin = [
      left + Math.floor((right - left) / 2),
      top + Math.floor((bottom - top) / 2)
    ]
  }
}

// The vertices as an SVG path, in vertex space, a subpath per curve:
export function getShapePath({ vertexList, closed }) {
  const commands = []
  for (const curve of getCurves(vertexList)) {
    commands.push(`M ${curve[0].vertex.join(' ')}`)
    for (const [, ...points] of getSegments(curve, closed)) {
      commands.push(`C ${points.flat().join(' ')}`)
    }
    if (closed) {
      commands.push('Z')
    }
  }
  return commands.join(' ')
}

// The vertices of each curve, without empty ones:
export function getCurves(vertexList) {
  const curves = [[]]
  for (const vertex of vertexList) {
    if (vertex === 'newCurve') {
      curves.push([])
    } else {
      curves.at(-1).push(vertex)
    }
  }
  return curves.filter(curve => curve.length > 0)
}

// The box as Flash bounds the shape. Flash pads the ends of segments and the
// extremes of curves by the whole stroke, cut to twips, but not where a curve
// starts, unless it starts flat there:
function getFlashBox({ vertexList, strokeWidth, closed }) {
  const padding = Math.trunc(strokeWidth * 20) / 20
  const min = [Infinity, Infinity]
  const max = [-Infinity, -Infinity]
  const addPoint = (point, padding, axes = [0, 1]) => {
    for (const axis of axes) {
      min[axis] = Math.min(min[axis], point[axis] - padding)
      max[axis] = Math.max(max[axis], point[axis] + padding)
    }
  }
  for (const curve of getCurves(vertexList)) {
    addPoint(curve[0].vertex, 0)
    for (const segment of getSegments(curve, closed)) {
      addPoint(segment[3], padding)
      if (!isStraight(segment)) {
        for (const axis of [0, 1]) {
          for (const t of getExtremes(segment, axis)) {
            addPoint(getCurvePoint(segment, t), padding, [axis])
          }
        }
      }
    }
  }
  return min[0] < Infinity
    ? [
        Math.floor(min[0]),
        Math.floor(min[1]),
        Math.ceil(max[0]),
        Math.ceil(max[1])
      ]
    : [0, 0, 0, 0]
}

// A curve's segments as Bézier points. Each curves from a vertex's `handle1`
// to the next vertex's `handle2`, both relative to their vertex:
function getSegments(curve, closed) {
  const count = curve.length
  return Array.from({ length: closed ? count : count - 1 }, (_, index) => {
    const from = curve[index]
    const to = curve[(index + 1) % count]
    return [
      from.vertex,
      addPoints(from.vertex, from.handle1),
      addPoints(to.vertex, to.handle2),
      to.vertex
    ]
  })
}

function isStraight([from, control1, control2, to]) {
  return (
    control1[0] === from[0] &&
    control1[1] === from[1] &&
    control2[0] === to[0] &&
    control2[1] === to[1]
  )
}

// Where a segment turns along an axis, the roots of its derivative in [0, 1),
// as a t² + b t + c:
function getExtremes([from, control1, control2, to], axis) {
  const a = to[axis] - from[axis] + 3 * (control1[axis] - control2[axis])
  const b = 2 * (from[axis] - 2 * control1[axis] + control2[axis])
  const c = control1[axis] - from[axis]
  const discriminant = b * b - 4 * a * c
  const roots =
    a === 0
      ? b === 0
        ? []
        : [-c / b]
      : discriminant < 0
        ? []
        : [-1, 1].map(sign => (-b + sign * Math.sqrt(discriminant)) / (2 * a))
  return roots.filter(t => t >= 0 && t < 1)
}

function getCurvePoint([from, control1, control2, to], t) {
  const u = 1 - t
  return [0, 1].map(
    axis => (
      u ** 3 * from[axis] +
      3 * u * u * t * control1[axis] +
      3 * u * t * t * control2[axis] +
      t ** 3 * to[axis]
    )
  )
}

// The box the vector editor saved around the vertices and their handles, a
// pixel or half the stroke wider on each side:
function getSavedBox(vertexList, strokeWidth) {
  const points = getVertices(vertexList).flatMap(
    ({ vertex, handle1, handle2 }) => [
      vertex,
      ...[handle1, handle2]
        .filter(Boolean)
        .map(handle => [vertex[0] + handle[0], vertex[1] + handle[1]])
    ]
  )
  if (points.length) {
    const margin = Math.max(1, strokeWidth / 2)
    const xs = points.map(([x]) => x)
    const ys = points.map(([, y]) => y)
    return [
      Math.floor(Math.min(...xs) - margin),
      Math.floor(Math.min(...ys) - margin),
      Math.ceil(Math.max(...xs) + margin),
      Math.ceil(Math.max(...ys) + margin)
    ]
  } else {
    return [0, 0, 0, 0]
  }
}

function getVertices(vertexList) {
  return vertexList.filter(vertex => vertex !== 'newCurve')
}

function addPoints(point, offset = [0, 0]) {
  return [point[0] + offset[0], point[1] + offset[1]]
}

// Values are a u32 type, then the value. Integer points are stored v, h;
// symbols once by name, then by number:
function readValue(reader) {
  const { view, bytes } = reader
  const readInt32 = () => {
    const value = view.getInt32(reader.offset)
    reader.offset += 4
    return value
  }
  const type = readInt32()
  if (type === 0x00) {
    return null
  } else if (type === 0x02) {
    const length = view.getUint32(reader.offset)
    reader.offset += 4
    if (length & 0x80000000) {
      return reader.symbols[length & 0x7fffffff]
    } else {
      const name = readText(
        bytes.subarray(reader.offset, reader.offset + length)
      )
      reader.offset += length
      reader.symbols.push(name)
      return name
    }
  } else if (type === 0x06) {
    const value = view.getFloat32(reader.offset)
    reader.offset += 4
    return value
  } else if (type === 0x07) {
    return Array.from({ length: readInt32() }, () => readValue(reader))
  } else if (type === 0x08) {
    const locV = readInt32()
    const locH = readInt32()
    return [locH, locV]
  } else if (type === 0x0a) {
    const entries = Array.from({ length: readInt32() }, () => [
      readValue(reader),
      readValue(reader)
    ])
    return Object.fromEntries(entries)
  } else if (type === 0x12) {
    return [readInt32(), readInt32(), readInt32()]
  } else {
    throw new Error(`Unsupported vector shape value type: ${type}.`)
  }
}
