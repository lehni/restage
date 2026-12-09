import { parseExpression } from './parse.js'

// Lingo's values and operators. Integers are JS numbers, floats are
// `LingoFloat`s (Lingo keeps `2.0` and `2` apart), VOID is `undefined`,
// TRUE and FALSE are `true` and `false`, strings are JS strings.

// Read by `string()` and the chunk functions; `the floatPrecision` and
// `the itemDelimiter` write here:
export const settings = {
  floatPrecision: 4,
  itemDelimiter: ','
}

// The base of compiled script classes, for what every script object can do:
export class ScriptObject {
  // `object.handler(#name)` tells whether the object has a handler, inherited
  // from its ancestor or not:
  handler(name) {
    return typeof this[name.name] === 'function'
  }
}

export class LingoFloat {
  static ilk = 'float'

  constructor(value) {
    this.value = value
  }

  valueOf() {
    return this.value
  }
}

export class LingoSymbol {
  static ilk = 'symbol'

  constructor(name) {
    this.name = name
  }
}

// Symbols are interned by their lowercase name and keep their first spelling:
const symbols = new Map()

export class LingoList extends Array {
  static ilk = 'list'

  // `map()` and friends return plain arrays:
  static get [Symbol.species]() {
    return Array
  }

  isSorted = false

  get count() {
    return this.length
  }

  getAt(index) {
    return this[index - 1]
  }

  setAt(index, item) {
    this[index - 1] = item
  }

  add(item) {
    if (this.isSorted) {
      const index = this.findIndex(other => lessThan(item, other))
      this.splice(index === -1 ? this.length : index, 0, item)
    } else {
      this.push(item)
    }
  }

  addAt(index, item) {
    this.splice(index - 1, 0, item)
  }

  append(item) {
    this.push(item)
  }

  deleteAt(index) {
    this.splice(index - 1, 1)
  }

  // Tell whether the item was found, as movies test it:
  deleteOne(item) {
    const index = this.getPos(item)
    if (index) {
      this.deleteAt(index)
    }
    return index ? 1 : 0
  }

  getOne(item) {
    return this.getPos(item)
  }

  getPos(item) {
    return this.findIndex(other => isSameItem(other, item)) + 1
  }

  findPos(item) {
    return this.getPos(item)
  }

  // Sorted lists give the position of the first item not less than this one,
  // others only find the item itself:
  findPosNear(item) {
    return this.isSorted
      ? findSortedPos([...this], item)
      : this.getPos(item)
  }

  getLast() {
    return this.at(-1)
  }

  sort() {
    // Lists of lists sort by their first items:
    super.sort(compare)
    this.isSorted = true
  }

  duplicate() {
    return LingoList.from(this, duplicate)
  }
}

export class PropList {
  static ilk = 'propList'

  entries = []
  isSorted = false

  // A dot read of a name the class doesn't have reads that property, so
  // `message.subject` works:
  constructor() {
    return new Proxy(this, {
      get(target, name, receiver) {
        return typeof name === 'symbol' || name in target
          ? Reflect.get(target, name, receiver)
          : target.getaProp(symbol(name))
      },
      set(target, name, value, receiver) {
        if (typeof name === 'symbol' || name in target) {
          return Reflect.set(target, name, value, receiver)
        } else {
          target.setaProp(symbol(name), value)
          return true
        }
      }
    })
  }

  *[Symbol.iterator]() {
    for (const [, value] of this.entries) {
      yield value
    }
  }

  get count() {
    return this.entries.length
  }

  findKey(key) {
    return this.entries.findIndex(([other]) => isSameItem(other, key))
  }

  // Brackets take positions, and keys of any other kind:
  getAt(index) {
    return typeof index === 'number'
      ? this.entries[index - 1]?.[1]
      : this.getaProp(index)
  }

  setAt(index, value) {
    if (typeof index === 'number') {
      this.entries[index - 1][1] = value
    } else {
      this.setaProp(index, value)
    }
  }

  getPropAt(index) {
    return this.entries[index - 1]?.[0]
  }

  getProp(key) {
    const index = this.findKey(key)
    if (index === -1) {
      throw new Error(`Unknown property: '${string(key)}'.`)
    }
    return this.entries[index][1]
  }

  getaProp(key) {
    return this.entries[this.findKey(key)]?.[1]
  }

  setaProp(key, value) {
    const index = this.findKey(key)
    if (index === -1) {
      this.addProp(key, value)
    } else {
      this.entries[index][1] = value
    }
  }

  setProp(key, value) {
    this.entries[this.findKey(key)][1] = value
  }

  addProp(key, value) {
    if (this.isSorted) {
      const index = this.entries.findIndex(([other]) => lessThan(key, other))
      this.entries.splice(
        index === -1 ? this.entries.length : index, 0, [key, value]
      )
    } else {
      this.entries.push([key, value])
    }
  }

  deleteProp(key) {
    const index = this.findKey(key)
    if (index !== -1) {
      this.entries.splice(index, 1)
    }
  }

  deleteAt(index) {
    this.entries.splice(index - 1, 1)
  }

  getOne(value) {
    return this.entries.find(([, other]) => isSameItem(other, value))?.[0] ?? 0
  }

  getPos(value) {
    return this.entries.findIndex(([, other]) => isSameItem(other, value)) + 1
  }

  findPos(key) {
    const index = this.findKey(key)
    return index === -1 ? undefined : index + 1
  }

  // Sorted lists give the position of the first property not less than the
  // key, others only find the key itself, or give the position after the
  // last property, as Director does:
  findPosNear(key) {
    if (this.isSorted) {
      return findSortedPos(
        this.entries.map(([other]) => other),
        key
      )
    } else {
      const index = this.findKey(key)
      return index === -1 ? this.count + 1 : index + 1
    }
  }

  sort() {
    this.entries.sort(([a], [b]) => compare(a, b))
    this.isSorted = true
  }

  duplicate() {
    return propList(
      ...this.entries.map(([key, value]) => [key, duplicate(value)])
    )
  }
}

export class Point {
  static ilk = 'point'

  constructor(locH, locV) {
    this.locH = locH
    this.locV = locV
  }

  get count() {
    return 2
  }

  getValues() {
    return [this.locH, this.locV]
  }

  getAt(index) {
    return this.getValues()[index - 1]
  }

  setAt(index, value) {
    this[index === 1 ? 'locH' : 'locV'] = value
  }

  duplicate() {
    return new Point(this.locH, this.locV)
  }

  inside(rect) {
    return rect.contains(this)
  }
}

// Dates are days, with the seconds since midnight to set:
export class LingoDate {
  static ilk = 'date'

  constructor(year, month, day) {
    this.year = year
    this.month = month
    this.day = day
    this.seconds = 0
  }
}

export class Rect {
  static ilk = 'rect'

  static names = ['left', 'top', 'right', 'bottom']

  constructor(left, top, right, bottom) {
    this.left = left
    this.top = top
    this.right = right
    this.bottom = bottom
  }

  get width() {
    return subtract(this.right, this.left)
  }

  get height() {
    return subtract(this.bottom, this.top)
  }

  get count() {
    return 4
  }

  getValues() {
    return [this.left, this.top, this.right, this.bottom]
  }

  getAt(index) {
    return this.getValues()[index - 1]
  }

  setAt(index, value) {
    this[Rect.names[index - 1]] = value
  }

  contains(point) {
    return (
      point.locH >= this.left &&
      point.locH < this.right &&
      point.locV >= this.top &&
      point.locV < this.bottom
    )
  }

  intersect(other) {
    return new Rect(
      max(this.left, other.left),
      max(this.top, other.top),
      min(this.right, other.right),
      min(this.bottom, other.bottom)
    )
  }

  union(other) {
    return new Rect(
      min(this.left, other.left),
      min(this.top, other.top),
      max(this.right, other.right),
      max(this.bottom, other.bottom)
    )
  }

  offset(h, v) {
    return new Rect(
      sum(this.left, h),
      sum(this.top, v),
      sum(this.right, h),
      sum(this.bottom, v)
    )
  }

  inflate(width, height) {
    return new Rect(
      subtract(this.left, width),
      subtract(this.top, height),
      sum(this.right, width),
      sum(this.bottom, height)
    )
  }

  duplicate() {
    return new Rect(...this.getValues())
  }
}

// Scores as Lingo hands them between the movie and film loops, with the size
// that film loops take from the stage:
export class Media {
  static ilk = 'media'

  constructor(score, rect) {
    this.score = score
    this.rect = rect
  }
}

export class Color {
  static ilk = 'color'

  constructor(red, green, blue) {
    this.red = red
    this.green = green
    this.blue = blue
  }

  duplicate() {
    return new Color(this.red, this.green, this.blue)
  }
}

// Images hold RGBA pixels. copyPixels() copies only where both rects overlap
// their images, on whole pixels, blended by the source's alpha. Its background
// transparent ink leaves out white:
export class LingoImage {
  static ilk = 'image'

  constructor(width, height, depth, rgba) {
    this.width = width
    this.height = height
    this.depth = depth
    this.rgba = rgba ?? new Uint8ClampedArray(width * height * 4).fill(255)
  }

  get rect() {
    return new Rect(0, 0, this.width, this.height)
  }

  getPixel(x, y) {
    const offset = (y * this.width + x) * 4
    const [red, green, blue] = this.rgba.subarray(offset, offset + 3)
    return new Color(red, green, blue)
  }

  fill(rect, { red, green, blue }) {
    const [left, top, right, bottom] = this.getPixelRect(rect)
    const pixel = [red, green, blue, 255]
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        this.rgba.set(pixel, (y * this.width + x) * 4)
      }
    }
  }

  copyPixels(source, destRect, sourceRect, props) {
    const isTransparent = props?.getaProp(new LingoSymbol('ink')) === 36
    const [destLeft, destTop, destRight, destBottom] = getPixels(destRect)
    const [sourceLeft, sourceTop, sourceRight, sourceBottom] =
      getPixels(sourceRect)
    const columns = getSamples(
      [sourceLeft, sourceRight, source.width],
      [destLeft, destRight],
      !isTransparent
    )
    const rows = getSamples(
      [sourceTop, sourceBottom, source.height],
      [destTop, destBottom],
      !isTransparent
    )
    const [left, top, right, bottom] = this.getPixelRect(destRect)
    const { rgba, width } = this
    // Blend a pixel in, leaving out white with background transparent ink:
    const drawPixel = (x, y, red, green, blue, alpha) => {
      const isWhite = red === 255 && green === 255 && blue === 255
      if (alpha && !(isTransparent && isWhite)) {
        const target = (y * width + x) * 4
        rgba[target] = blend(red, rgba[target], alpha)
        rgba[target + 1] = blend(green, rgba[target + 1], alpha)
        rgba[target + 2] = blend(blue, rgba[target + 2], alpha)
      }
    }
    // Movies copy whole stages every frame, so allocate nothing per pixel and
    // loop by index, which Safari runs several times faster. Copies that take
    // at most one source pixel for each pixel read it directly, as a single
    // sample's weight divides out again:
    const isNearest = (
      columns.every(samples => samples.length <= 1) &&
      rows.every(samples => samples.length <= 1)
    )
    if (isNearest) {
      const getIndices = samples =>
        Int32Array.from(samples, ([sample]) => sample?.[0] ?? -1)
      const sourceXs = getIndices(columns)
      const sourceYs = getIndices(rows)
      for (let y = top; y < bottom; y++) {
        const sourceY = sourceYs[y - destTop]
        if (sourceY >= 0) {
          for (let x = left; x < right; x++) {
            const sourceX = sourceXs[x - destLeft]
            if (sourceX >= 0) {
              const offset = (sourceY * source.width + sourceX) * 4
              drawPixel(
                x,
                y,
                source.rgba[offset],
                source.rgba[offset + 1],
                source.rgba[offset + 2],
                source.rgba[offset + 3]
              )
            }
          }
        }
      }
    } else {
      for (let y = top; y < bottom; y++) {
        const samplesY = rows[y - destTop]
        for (let x = left; x < right; x++) {
          const samplesX = columns[x - destLeft]
          let red = 0
          let green = 0
          let blue = 0
          let alpha = 0
          let total = 0
          for (let j = 0; j < samplesY.length; j++) {
            const [sourceY, weightY] = samplesY[j]
            for (let i = 0; i < samplesX.length; i++) {
              const [sourceX, weightX] = samplesX[i]
              const offset = (sourceY * source.width + sourceX) * 4
              const weight = weightX * weightY
              red += source.rgba[offset] * weight
              green += source.rgba[offset + 1] * weight
              blue += source.rgba[offset + 2] * weight
              alpha += source.rgba[offset + 3] * weight
              total += weight
            }
          }
          if (total) {
            drawPixel(
              x,
              y,
              Math.round(red / total),
              Math.round(green / total),
              Math.round(blue / total),
              Math.round(alpha / total)
            )
          }
        }
      }
    }
  }

  // The whole pixels of a rect within the image:
  getPixelRect(rect) {
    const [left, top, right, bottom] = getPixels(rect)
    return [
      Math.max(left, 0),
      Math.max(top, 0),
      Math.min(right, this.width),
      Math.min(bottom, this.height)
    ]
  }

  duplicate() {
    return new LingoImage(
      this.width,
      this.height,
      this.depth,
      this.rgba.slice()
    )
  }
}

// The source pixels each destination pixel takes along one axis, with their
// weights. Director averages the pixels it shrinks, by how much of them each
// destination pixel covers, and takes the nearest one when it enlarges, or
// with background transparent ink:
function getSamples([start, end, size], [destStart, destEnd], isAveraged) {
  const scale = (end - start) / (destEnd - destStart)
  return Array.from({ length: destEnd - destStart }, (_, i) => {
    if (isAveraged && scale > 1) {
      const from = start + i * scale
      const to = from + scale
      const samples = []
      for (let index = Math.floor(from); index < to; index++) {
        if (index >= 0 && index < size) {
          samples.push([index, Math.min(index + 1, to) - Math.max(index, from)])
        }
      }
      return samples
    } else {
      const index = Math.floor(start + (i + 0.5) * scale)
      return index >= 0 && index < size ? [[index, 1]] : []
    }
  })
}

// Blend a channel over the one below it, by the source's alpha:
function blend(value, below, alpha) {
  return Math.round((value * alpha + below * (255 - alpha)) / 255)
}

// Constructors

export function list(...items) {
  return LingoList.from(items)
}

export function propList(...entries) {
  const props = new PropList()
  for (const [key, value] of entries) {
    props.addProp(key, value)
  }
  return props
}

export function point(locH, locV) {
  return new Point(locH, locV)
}

export function date(year, month, day) {
  return new LingoDate(year, month, day)
}

// New images are white:
export function image(width, height, depth = 32) {
  return new LingoImage(width, height, depth)
}

export function rect(...values) {
  return values.length === 2
    ? new Rect(values[0].locH, values[0].locV, values[1].locH, values[1].locV)
    : new Rect(...values)
}

// `rgb(red, green, blue)`, or `rgb("#RRGGBB")`:
export function rgb(red, green, blue) {
  if (typeof red === 'string') {
    const hex = Number.parseInt(red.replace(/^#/, ''), 16)
    return new Color(hex >> 16, (hex >> 8) & 255, hex & 255)
  } else {
    return new Color(red, green, blue)
  }
}

export function symbol(name) {
  const key = string(name).toLowerCase()
  let value = symbols.get(key)
  if (!value) {
    value = new LingoSymbol(string(name))
    symbols.set(key, value)
  }
  return value
}

// Strings that hold no number stay strings, as Director's float("Lb") is "Lb":
export function float(value) {
  return typeof value === 'string' && (value === '' || !isNumericString(value))
    ? value
    : new LingoFloat(toNumber(value))
}

// Lingo rounds to the nearest integer, halves away from zero, and keeps VOID.
// Strings give the whole number they start with, in 32 bits, or VOID:
export function integer(value) {
  if (typeof value === 'string') {
    const match = /^\s*(-?\d+)(?![\w.])/.exec(value)
    return match ? Number(BigInt.asIntN(32, BigInt(match[1]))) : undefined
  } else {
    const number = value === undefined ? NaN : toNumber(value)
    return Number.isNaN(number)
      ? undefined
      : Math.sign(number) * Math.round(Math.abs(number))
  }
}

export function string(value) {
  return typeof value === 'string'
    ? value
    : value === undefined
      ? ''
      : formatValue(value)
}

// Lingo's `value()`, for what the corpus hands it: literals, `point()`,
// `rect()`, `rgb()` and the names of globals.
export function value(text, globals = {}) {
  if (typeof text === 'string') {
    let expression
    try {
      expression = parseExpression(text)
    } catch {
      return undefined
    }
    return evaluate(expression, globals)
  } else {
    return text
  }
}

// Operators

// Lingo's `+`. `add` is Lingo's own function for lists:
export function sum(a, b) {
  return calculate(a, b, (x, y) => x + y)
}

export function subtract(a, b) {
  return calculate(a, b, (x, y) => x - y)
}

export function multiply(a, b) {
  return calculate(a, b, (x, y) => x * y)
}

// Integer division truncates toward zero. Director refuses to divide by zero,
// floats too:
export function divide(a, b) {
  return calculate(a, b, (x, y, isFloat) => {
    if (y === 0) {
      throw new Error('Division by zero.')
    }
    return isFloat ? x / y : Math.trunc(x / y)
  })
}

export function mod(a, b) {
  return calculate(a, b, (x, y) => x % y)
}

export function negate(a) {
  return calculate(a, 0, x => -x)
}

// VOID equals VOID, and 0 when on the left. A string that holds a number
// compares as that number, an empty one as 0, as ScummVM's `Datum::equalTo()`
// documents Director:
export function equals(a, b) {
  if (a === undefined || b === undefined) {
    return a === b || a === undefined && b === 0
  } else if (isSequence(a) && isSequence(b)) {
    const values = getValues(a)
    const others = getValues(b)
    return (
      values.length === others.length &&
      values.every((value, index) => equals(value, others[index]))
    )
  } else if (a instanceof PropList && b instanceof PropList) {
    return (
      a.count === b.count &&
      a.entries.every(
        ([key, value], index) => (
          equals(key, b.entries[index][0]) && equals(value, b.entries[index][1])
        )
      )
    )
  } else if (a instanceof Color && b instanceof Color) {
    return a.red === b.red && a.green === b.green && a.blue === b.blue
  } else if (isNumeric(a) && isNumeric(b) || isNumberPair(a, b)) {
    return toNumber(a) === toNumber(b)
  } else if (isText(a) && isText(b) || isTextPair(a, b)) {
    return string(a).toLowerCase() === string(b).toLowerCase()
  } else {
    return a === b
  }
}

export function notEquals(a, b) {
  return !equals(a, b)
}

export function lessThan(a, b) {
  return compare(a, b) < 0
}

export function lessOrEqual(a, b) {
  return compare(a, b) <= 0
}

export function greaterThan(a, b) {
  return compare(a, b) > 0
}

export function greaterOrEqual(a, b) {
  return compare(a, b) >= 0
}

export function concat(a, b) {
  return string(a) + string(b)
}

export function concatWithSpace(a, b) {
  return string(a) + ' ' + string(b)
}

export function contains(a, b) {
  return string(a).toLowerCase().includes(string(b).toLowerCase())
}

export function starts(a, b) {
  return string(a).toLowerCase().startsWith(string(b).toLowerCase())
}

// Lingo's truth, for conditions: non-zero numbers and TRUE.
export function isTrue(value) {
  return value instanceof LingoFloat
    ? value.value !== 0
    : Boolean(value)
}

// Lists and chunks as functions: `count(list)`, `getAt(list, 1)`, …

export function count(collection) {
  return collection.count
}

export function getAt(collection, index) {
  return collection.getAt(index)
}

export function setAt(collection, index, value) {
  collection.setAt(index, value)
}

export function getLast(collection) {
  return collection.getLast()
}

export function add(collection, value) {
  collection.add(value)
}

export function addAt(collection, index, value) {
  collection.addAt(index, value)
}

export function append(collection, value) {
  collection.append(value)
}

export function deleteAt(collection, index) {
  collection.deleteAt(index)
}

export function deleteOne(collection, value) {
  return collection.deleteOne(value)
}

export function getOne(collection, value) {
  return collection.getOne(value)
}

export function getPos(collection, value) {
  return collection.getPos(value)
}

export function findPos(collection, value) {
  return collection.findPos(value)
}

export function findPosNear(collection, value) {
  return collection.findPosNear(value)
}

export function getProp(collection, key) {
  return collection.getProp(key)
}

export function getaProp(collection, key) {
  return collection.getaProp(key)
}

export function setaProp(collection, key, value) {
  collection.setaProp(key, value)
}

export function addProp(collection, key, value) {
  collection.addProp(key, value)
}

export function deleteProp(collection, key) {
  collection.deleteProp(key)
}

export function getPropAt(collection, index) {
  return collection.getPropAt(index)
}

export function sort(collection) {
  collection.sort()
}

export function duplicate(value) {
  return typeof value?.duplicate === 'function' ? value.duplicate() : value
}

export function inside(point, rect) {
  return point.inside(rect)
}

export function intersect(rect, other) {
  return rect.intersect(other)
}

export function union(rect, other) {
  return rect.union(other)
}

export function inflate(rect, width, height) {
  return rect.inflate(width, height)
}

// `s.char[2]`, `s.word[1..2]`; on a property list, `reader.line` reads its
// `#line` property instead:
export function chunk(value, kind, index, end = index) {
  if (value instanceof PropList) {
    return getAt(value.getaProp(symbol(kind)), index)
  } else {
    const text = getText(value)
    const [first, last] = getSpanRange(getSpans(text, kind), index, end)
    return first && last && end >= index
      ? text.slice(first.start, last.end)
      : ''
  }
}

// `s.line.count`, or a property named like a chunk on a property list:
export function chunks(value, kind) {
  return value instanceof PropList
    ? value.getaProp(symbol(kind))
    : { count: getSpans(getText(value), kind.replace(/s$/, '')).length }
}

export function putInto(target, value, [kind, index, end] = []) {
  return kind
    ? replaceChunk(target, kind, index, end, () => string(value))
    : setText(target, string(value))
}

export function putAfter(target, value, [kind, index, end] = []) {
  return kind
    ? replaceChunk(target, kind, index, end, text => text + string(value))
    : setText(target, getText(target) + string(value))
}

export function putBefore(target, value, [kind, index, end] = []) {
  return kind
    ? replaceChunk(target, kind, index, end, text => string(value) + text)
    : setText(target, string(value) + getText(target))
}

export function setChunkProperty(
  member,
  [kind, index, end = index],
  name,
  value
) {
  const [first, last] = getSpanRange(getSpans(member.text, kind), index, end)
  if (first && last) {
    member.setChunkProperty(first.start, last.end, name, value)
  }
}

// Deleting an item or a line takes its delimiter along:
// `hilite char 2 to 4 of field f` selects the chunk in the field, and one
// past its text none:
export function hilite(member, [kind, index, end = index]) {
  const [first, last] = getSpanRange(getSpans(member.text, kind), index, end)
  member.selection = first && last ? [first.start, last.end] : null
}

export function deleteChunk(target, [kind, index, end = index]) {
  const text = getText(target)
  const spans = getSpans(text, kind)
  const [first, last] = getSpanRange(spans, index, end)
  if (first && last) {
    const next = spans[end]
    const isDelimited = kind === 'item' || kind === 'line'
    const start =
      isDelimited && !next && index > 1
        ? spans[index - 2].end
        : first.start
    const stop = isDelimited && next ? next.start : last.end
    return setText(target, text.slice(0, start) + text.slice(stop))
  } else {
    return target
  }
}

// Predicates

export function voidP(value) {
  return value === undefined
}

export function objectP(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof LingoFloat) &&
    !(value instanceof LingoSymbol)
  )
}

export function listP(value) {
  return value instanceof LingoList || value instanceof PropList
}

export function stringP(value) {
  return typeof value === 'string'
}

export function integerP(value) {
  return Number.isInteger(value)
}

export function floatP(value) {
  return value instanceof LingoFloat
}

export function symbolP(value) {
  return value instanceof LingoSymbol
}

// `ilk(value)` is a symbol naming the type, `ilk(value, #type)` tests it.
// Classes name their own with a static `ilk`, script instances are
// `#instance`:
export function ilk(value, type) {
  const name = getIlk(value)
  return type === undefined
    ? symbol(name)
    : equals(type, symbol(name)) ||
      equals(type, symbol('list')) && name === 'propList' ||
      equals(type, symbol('number')) && ['integer', 'float'].includes(name) ||
      equals(type, symbol('object')) && objectP(value)
}

// Maths

export function abs(value) {
  return calculate(value, 0, Math.abs)
}

// Lingo's square root of an integer is an integer:
export function sqrt(value) {
  const result = Math.sqrt(toNumber(value))
  return value instanceof LingoFloat ? float(result) : integer(result)
}

export function sin(value) {
  return float(Math.sin(toNumber(value)))
}

export function cos(value) {
  return float(Math.cos(toNumber(value)))
}

export function tan(value) {
  return float(Math.tan(toNumber(value)))
}

export function atan(value) {
  return float(Math.atan(toNumber(value)))
}

export function power(base, exponent) {
  return float(Math.pow(toNumber(base), toNumber(exponent)))
}

export function log(value) {
  return float(Math.log(toNumber(value)))
}

// `min(a, b, …)` or `min(list)`:
export function min(...values) {
  return getExtreme(values, (a, b) => lessThan(a, b))
}

export function max(...values) {
  return getExtreme(values, (a, b) => greaterThan(a, b))
}

export function random(count) {
  return 1 + Math.floor(Math.random() * count)
}

export function bitAnd(a, b) {
  return toNumber(a) & toNumber(b)
}

// Characters are MacRoman, as Director stores them:
const macRoman = new TextDecoder('macintosh')
const macRomanCodes = new Map(
  Array.from({ length: 256 }, (_, code) => [
    macRoman.decode(new Uint8Array([code])),
    code
  ])
)

export function numToChar(code) {
  return macRoman.decode(new Uint8Array([code]))
}

export function charToNum(text) {
  return text ? macRomanCodes.get(text[0]) ?? text.charCodeAt(0) : 0
}

// `offset(part, text)` finds a string, `offset(rect, h, v)` moves a rect:
export function offset(part, text, offsetV) {
  return part instanceof Rect
    ? part.offset(text, offsetV)
    : string(text).toLowerCase().indexOf(string(part).toLowerCase()) + 1
}

export function length(text) {
  return string(text).length
}

function getExtreme(values, isBetter) {
  const items =
    values.length === 1 && listP(values[0])
      ? [...values[0]]
      : values
  return items.reduce((best, item) => (isBetter(item, best) ? item : best))
}

// Objects such as sprites count by their value:
function toNumber(value) {
  return typeof value === 'number'
    ? value
    : value instanceof LingoFloat
      ? value.value
      : typeof value === 'boolean'
        ? Number(value)
        : value === undefined
          ? 0
          : typeof value === 'string'
            ? value === ''
              ? 0
              : Number.parseFloat(value)
            : Number(value)
}

// Lists find strings by their case, though `=` ignores it:
function isSameItem(a, b) {
  return typeof a === 'string' && typeof b === 'string'
    ? a === b
    : equals(a, b)
}

function isNumeric(value) {
  return (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value instanceof LingoFloat
  )
}

// A number and a string that holds a number, or is empty:
function isNumberPair(a, b) {
  return (
    isNumeric(a) && isNumericString(b) ||
    isNumericString(a) && isNumeric(b)
  )
}

// A number and a string that doesn't hold one, compared as text:
function isTextPair(a, b) {
  return (
    isNumeric(a) && typeof b === 'string' ||
    typeof a === 'string' && isNumeric(b)
  )
}

function isNumericString(value) {
  return (
    typeof value === 'string' && (
      value === '' ||
      Number.isFinite(Number(value)) && value.trim() !== ''
    )
  )
}

function isText(value) {
  return typeof value === 'string' || value instanceof LingoSymbol
}

function isSequence(value) {
  return (
    value instanceof LingoList ||
    value instanceof Point ||
    value instanceof Rect
  )
}

function getValues(sequence) {
  return sequence instanceof LingoList ? [...sequence] : sequence.getValues()
}

// Arithmetic works element-wise on points, rects and lists, mixed with each
// other or with a number. The result takes the richer type:
function calculate(a, b, operation) {
  if (a instanceof Color && b instanceof Color) {
    const [red, green, blue] = ['red', 'green', 'blue'].map(key =>
      clamp(operation(a[key], b[key]), 0, 255)
    )
    return new Color(red, green, blue)
  } else if (isSequence(a) || isSequence(b)) {
    const values = isSequence(a) ? getValues(a) : null
    const others = isSequence(b) ? getValues(b) : null
    const size = Math.min(
      values?.length ?? Infinity,
      others?.length ?? Infinity
    )
    const results = Array.from({ length: size }, (_, index) =>
      calculate(
        values ? values[index] : a,
        others ? others[index] : b,
        operation
      )
    )
    // The result has the type of the first sequence, as in ScummVM's
    // `LC::mapBinaryOp()`:
    const type = isSequence(a) ? a : b
    return type instanceof Rect
      ? new Rect(...results)
      : type instanceof Point
        ? new Point(...results)
        : LingoList.from(results)
  } else {
    const isFloat = a instanceof LingoFloat || b instanceof LingoFloat
    const result = operation(toNumber(a), toNumber(b), isFloat)
    return isFloat ? float(result) : result
  }
}

// VOID is less than anything but VOID and 0, as in `Datum::compareTo()`:
function compare(a, b) {
  if (a === undefined || b === undefined) {
    return equals(a, b) ? 0 : a === undefined ? -1 : 1
  } else if (isSequence(a) && isSequence(b)) {
    return compare(getValues(a)[0], getValues(b)[0])
  } else if (isNumberPair(a, b)) {
    return toNumber(a) - toNumber(b)
  } else if (typeof a === 'string' || typeof b === 'string') {
    const x = string(a).toLowerCase()
    const y = string(b).toLowerCase()
    return x < y ? -1 : x > y ? 1 : 0
  } else if (a instanceof LingoSymbol && b instanceof LingoSymbol) {
    return compare(a.name, b.name)
  } else {
    return toNumber(a) - toNumber(b)
  }
}

// The position of the first of the sorted values not less than the value,
// or the one after the last:
function findSortedPos(values, value) {
  const index = values.findIndex(other => !lessThan(other, value))
  return index === -1 ? values.length + 1 : index + 1
}

function getIlk(value) {
  return value === undefined
    ? 'void'
    : typeof value === 'number' || typeof value === 'boolean'
      ? 'integer'
      : typeof value === 'string'
        ? 'string'
        : value?.constructor?.ilk ?? 'instance'
}

function formatValue(value) {
  return typeof value === 'number'
    ? String(value)
    : typeof value === 'boolean'
      ? value
        ? '1'
        : '0'
      : value instanceof LingoFloat
        ? formatFloat(value.value)
        : value instanceof LingoSymbol
          ? value.name
          : value === null
            ? '<null>'
            : typeof value === 'object'
              ? formatLiteral(value)
              : String(value)
}

function formatFloat(number) {
  const { floatPrecision } = settings
  return floatPrecision > 0
    ? number.toFixed(floatPrecision)
    : String(Math.round(number))
}

// Values as Lingo prints them inside lists: strings quoted, symbols with `#`.
function formatLiteral(value) {
  return typeof value === 'string'
    ? `"${value}"`
    : value instanceof LingoSymbol
      ? `#${value.name}`
      : value instanceof LingoList
        ? `[${value.map(formatLiteral).join(', ')}]`
        : value instanceof PropList
          ? value.count
            ? `[${value.entries.map(
                  ([key, item]) =>
                    `${formatLiteral(key)}: ${formatLiteral(item)}`
                ).join(', ')}]`
            : '[:]'
          : value instanceof Point
            ? `point(${value.getValues().map(formatLiteral).join(', ')})`
            : value instanceof Rect
              ? `rect(${value.getValues().map(formatLiteral).join(', ')})`
              : value instanceof Color
                ? `rgb(${value.red}, ${value.green}, ${value.blue})`
                : value === undefined
                  ? '<Void>'
                  : value instanceof ScriptObject
                    ? `<offspring "${value.constructor.scriptName}">`
                    : value instanceof LingoFloat || typeof value !== 'object'
                      ? formatValue(value)
                      : value.toString === Object.prototype.toString
                        ? '<Object>'
                        : String(value)
}

function getText(value) {
  return typeof value === 'string' ? value : string(value?.text ?? value)
}

// Members hold their text, strings are replaced:
function setText(target, text) {
  if (typeof target === 'object' && target !== null && 'text' in target) {
    target.text = text
    return target
  } else {
    return text
  }
}

// The start and end of each chunk of a kind in a text:
function getSpans(text, kind) {
  const spans = []
  if (kind === 'char') {
    for (let index = 0; index < text.length; index++) {
      spans.push({ start: index, end: index + 1 })
    }
  } else if (kind === 'word') {
    for (const match of text.matchAll(/[^ \t\r\n]+/g)) {
      spans.push({ start: match.index, end: match.index + match[0].length })
    }
  } else if (text) {
    const delimiter = kind === 'item' ? settings.itemDelimiter : '\r'
    let start = 0
    const pattern = new RegExp(escapeRegExp(delimiter), 'g')
    for (const match of text.matchAll(pattern)) {
      spans.push({ start, end: match.index })
      start = match.index + match[0].length
    }
    spans.push({ start, end: text.length })
  }
  return spans
}

// Putting into an item or line past the last one adds empty ones first:
function replaceChunk(target, kind, index, end = index, replace) {
  let text = getText(target)
  let spans = getSpans(text, kind)
  if (kind === 'item' || kind === 'line') {
    const delimiter = kind === 'item' ? settings.itemDelimiter : '\r'
    const missing = index - Math.max(spans.length, 1)
    if (missing > 0) {
      text += delimiter.repeat(missing)
      spans = getSpans(text, kind)
    }
  }
  const [first, last] = getSpanRange(spans, index, end)
  const [start, stop] =
    first && last
      ? [first.start, last.end]
      : [text.length, text.length]
  return setText(
    target,
    text.slice(0, start) + replace(text.slice(start, stop)) + text.slice(stop)
  )
}

// The first and last span from `index` to `end`, which stops at the last
// span there is:
function getSpanRange(spans, index, end) {
  return [spans[index - 1], spans[Math.min(end, spans.length) - 1]]
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function evaluate(expression, globals) {
  const { type } = expression
  const evaluateAll = expressions =>
    expressions.map(
      expression => evaluate(expression, globals)
    )
  if (type === 'Number') {
    return expression.isFloat ? float(expression.value) : expression.value
  } else if (type === 'String') {
    return expression.value
  } else if (type === 'Symbol') {
    return symbol(expression.name)
  } else if (type === 'Constant' && expression.name in constants) {
    return constants[expression.name]
  } else if (type === 'Unary' && expression.operator === '-') {
    return negate(evaluate(expression.operand, globals))
  } else if (type === 'List') {
    return list(...evaluateAll(expression.items))
  } else if (type === 'PropList') {
    return propList(...expression.entries.map(evaluateAll))
  } else if (
    type === 'CallExpression' &&
    expression.callee.toLowerCase() in constructors
  ) {
    const construct = constructors[expression.callee.toLowerCase()]
    return construct(...evaluateAll(expression.args))
  } else if (type === 'Identifier') {
    const name = expression.name.toLowerCase()
    const key = Object.keys(globals).find(key => key.toLowerCase() === name)
    return key ? globals[key] : undefined
  } else {
    throw new Error(`Unsupported value() expression: '${type}'.`)
  }
}

const constants = {
  true: true,
  false: false,
  void: undefined,
  empty: '',
  return: '\r',
  tab: '\t',
  space: ' ',
  quote: '"',
  pi: new LingoFloat(Math.PI)
}

const constructors = { point, rect, rgb, list, symbol, float, integer }

// Images draw rects with fractions on whole pixels:
function getPixels({ left, top, right, bottom }) {
  return [left, top, right, bottom].map(Math.round)
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}
