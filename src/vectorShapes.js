import { getView, readText } from './bytes.js'

// Vector shape members, as the Vector Shape Xtra saves them: after the xtra's
// name, a length, 'FLSH' and the length again, 39 fields of 4 bytes, then
// typed values: the four colours and the vertex list. Positions are in vertex
// space, where the member keeps its origin, the point that sits at the
// sprite's loc. The vertex list holds 'newCurve' where a new curve starts, as
// Lingo's [#newCurve].

const fillModes = ['none', 'solid', 'gradient']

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
  // The saved registration point is relative to the box around the vertices:
  const [left, top] = getShapeBox({ vertexList, strokeWidth })
  return {
    vertexList,
    origin: [left + field(4), top + field(3)],
    centerRegPoint: !!field(2),
    closed: !!field(30),
    strokeWidth,
    fillMode: fillModes[field(32)],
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
    strokeColor: [0, 0, 0],
    fillColor: [255, 255, 255],
    bgColor: [255, 255, 255],
    endColor: [255, 0, 0]
  }
}

// The box around the vertices and their handles, a pixel or half the stroke
// wider on each side, in whole pixels: [left, top, right, bottom].
export function getShapeBox({ vertexList, strokeWidth }) {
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
  if (member.regPointVertex > 0) {
    // Lingo empties shapes before it adds their vertices again:
    const vertex = getVertices(vertexList)[member.regPointVertex - 1]?.vertex
    member.origin = vertex ? [...vertex] : member.origin
  } else if (member.centerRegPoint) {
    const [left, top, right, bottom] = getShapeBox(member)
    member.origin = [
      Math.round((left + right) / 2),
      Math.round((top + bottom) / 2)
    ]
  }
}

// The vertices as an SVG path, in vertex space, a subpath per curve. Each
// segment curves from a vertex's `handle1` to the next vertex's `handle2`,
// both relative to their vertex:
export function getShapePath({ vertexList, closed }) {
  const commands = []
  for (const curve of getCurves(vertexList)) {
    const count = curve.length
    commands.push(`M ${curve[0].vertex.join(' ')}`)
    for (let i = 0; i < (closed ? count : count - 1); i++) {
      const from = curve[i]
      const to = curve[(i + 1) % count]
      const control1 = addPoints(from.vertex, from.handle1)
      const control2 = addPoints(to.vertex, to.handle2)
      commands.push(`C ${[control1, control2, to.vertex].flat().join(' ')}`)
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
