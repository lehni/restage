import {
  Color,
  LingoImage,
  LingoList,
  Media,
  PropList,
  list,
  point,
  propList,
  isTrue,
  rect,
  string,
  symbol
} from '../lingo/values.js'
import {
  getCurves,
  getShapeBox,
  getShapeSize,
  setVertexList
} from '../vectorShapes.js'
import { createFilmLoop } from '../members.js'
import { getCharLoc, layoutText, styleRuns } from '../texts.js'
import { readSwf } from '../swf.js'
import { isAdjustedField } from '../sprites.js'
import { decodeBitmap } from '../bitmaps.js'

const members = new WeakMap()

const fontStyles = ['bold', 'italic', 'underline']

// What empty sprites and `member(0)` give:
export const emptyMember = { castLib: 0, slot: 0, type: 'empty', name: '' }

// A cast member as Lingo sees it, around the disassembled member. Each member
// has one, so Lingo can compare them:
export class Member {
  static ilk = 'member'

  // Lingo prints members by their numbers:
  toString() {
    const { slot, castLib } = this.member
    return `(member ${slot} of castLib ${castLib})`
  }

  static get(movie, member) {
    if (!members.has(member)) {
      members.set(member, new Member(movie, member))
    }
    return members.get(member)
  }

  constructor(movie, member) {
    this.movie = movie
    this.member = member
  }

  get name() {
    return this.member.name
  }

  set name(name) {
    this.member.name = name
  }

  get number() {
    const { slot, castLib } = this.member
    return castLib ? (castLib - 1) * 65536 + slot : 0
  }

  get memberNum() {
    return this.member.slot
  }

  get castLibNum() {
    return this.member.castLib
  }

  get type() {
    return symbol(this.member.xtraName ?? this.member.type)
  }

  get isVectorShape() {
    return this.member.xtraName === 'vectorShape'
  }

  // [left, top, right, bottom], in vertex space for vector shapes:
  getBox() {
    return this.isVectorShape
      ? getShapeBox(this.member)
      : this.member.rect ?? [0, 0, 0, 0]
  }

  get width() {
    const [left, , right] = this.getBox()
    return right - left
  }

  // Text members have a box Lingo can size:
  set width(width) {
    const [left, top, , bottom] = this.member.rect
    this.member.rect = [left, top, left + Number(width), bottom]
  }

  get height() {
    const [, top, , bottom] = this.getBox()
    return bottom - top
  }

  set height(height) {
    const [left, top, right] = this.member.rect
    this.member.rect = [left, top, right, top + Number(height)]
  }

  // A field's rect holds all its text, while the box Lingo gives it sizes
  // its sprite:
  get rect() {
    return rect(
      0,
      0,
      this.width,
      ['field', 'button'].includes(this.member.type)
        ? this.layoutText().height
        : this.height
    )
  }

  set rect({ left, top, right, bottom }) {
    this.member.rect = [left, top, right, bottom]
  }

  get lineHeight() {
    const [{ ascent, descent }] = this.layoutText().lines
    return ascent + descent
  }

  layoutText() {
    return layoutText(this.member, name => this.movie.getFont(name))
  }

  // Fields frame their box with a border, a margin and a shadow:
  get border() {
    return this.member.border
  }

  set border(border) {
    this.member.border = Number(border)
  }

  get margin() {
    return this.member.margin
  }

  set margin(margin) {
    this.member.margin = Number(margin)
  }

  get boxDropShadow() {
    return this.member.boxDropShadow
  }

  set boxDropShadow(boxDropShadow) {
    this.member.boxDropShadow = Number(boxDropShadow)
  }

  get boxType() {
    return symbol(this.member.boxType)
  }

  // Other box types keep the box that #adjust gave the text:
  set boxType(boxType) {
    if (isAdjustedField(this.member)) {
      this.height = this.layoutText().height
    }
    this.member.boxType = boxType.name
  }

  get wordWrap() {
    return this.member.wordWrap
  }

  set wordWrap(wordWrap) {
    this.member.wordWrap = isTrue(wordWrap)
  }

  // Bitmaps give their own image, which Lingo may draw into, so sprites draw
  // it anew. Images that Lingo sets are copied in place of theirs, centred:
  get image() {
    const { member } = this
    member.image ??= decodeBitmap(this.movie, member)
    member.imageVersion = (member.imageVersion ?? 0) + 1
    const { width, height, rgba } = member.image
    return new LingoImage(width, height, member.depth ?? 32, rgba)
  }

  set image({ width, height, depth, rgba }) {
    Object.assign(this.member, {
      image: { width, height, rgba: rgba.slice() },
      imageVersion: (this.member.imageVersion ?? 0) + 1,
      width,
      height,
      depth,
      rect: [0, 0, width, height],
      regPoint: [Math.floor(width / 2), Math.floor(height / 2)]
    })
  }

  // Sprites draw from the member, so a new registration point moves them.
  // Vector shapes keep it as their origin in vertex space, and stop centring
  // it once it is set:
  get regPoint() {
    return point(
      ...(
        this.isVectorShape
          ? getShapeSize(this.member).regPoint
          : this.member.regPoint ?? [0, 0]
      )
    )
  }

  set regPoint(regPoint) {
    if (this.isVectorShape) {
      const [left, top] = this.getBox()
      this.member.origin = [left + regPoint.locH, top + regPoint.locV]
      this.member.centerRegPoint = false
      this.member.regPointVertex = 0
    } else {
      this.member.regPoint = [regPoint.locH, regPoint.locV]
    }
  }

  get centerRegPoint() {
    return this.member.centerRegPoint
  }

  // Centring the reg point and placing it on a vertex replace each other:
  set centerRegPoint(centerRegPoint) {
    this.member.centerRegPoint = !!centerRegPoint
    if (this.isVectorShape) {
      if (centerRegPoint) {
        this.member.regPointVertex = 0
      }
      setVertexList(this.member, this.member.vertexList)
    }
  }

  // Vertices are property lists of points, `handle1` and `handle2` relative
  // to their vertex, and [#newCurve] starts a new curve. Points may come in as
  // lists:
  get vertexList() {
    return LingoList.from(this.member.vertexList, vertex =>
      vertex === 'newCurve'
        ? list(symbol('newCurve'))
        : propList(
            ...Object.entries(vertex).map(([key, [locH, locV]]) => [
              symbol(key),
              point(locH, locV)
            ])
          )
    )
  }

  set vertexList(vertexList) {
    setVertexList(
      this.member,
      [...vertexList].map(vertex =>
        vertex instanceof PropList
          ? Object.fromEntries(
              vertex.entries.map(([key, value]) => [
                key.name,
                getCoordinates(value)
              ])
            )
          : 'newCurve'
      )
    )
  }

  // Insert a vertex before the one at the index, with its handles if given:
  addVertex(index, vertex, handle1, handle2) {
    const vertexList = [...this.member.vertexList]
    vertexList.splice(index - 1, 0, {
      vertex: getCoordinates(vertex),
      ...(handle1 && {
        handle1: getCoordinates(handle1),
        handle2: getCoordinates(handle2)
      })
    })
    setVertexList(this.member, vertexList)
  }

  // `curve[c].vertex[n]` reads and moves the vertices of each curve:
  get curve() {
    return LingoList.from(getCurves(this.member.vertexList), vertices => ({
      vertex: new CurveVertices(this.member, vertices)
    }))
  }

  get regPointVertex() {
    return this.member.regPointVertex ?? 0
  }

  set regPointVertex(regPointVertex) {
    this.member.regPointVertex = Number(regPointVertex)
    if (regPointVertex > 0) {
      this.member.centerRegPoint = false
    }
    setVertexList(this.member, this.member.vertexList)
  }

  get fillColor() {
    return new Color(...this.member.fillColor)
  }

  set fillColor(color) {
    this.member.fillColor = [color.red, color.green, color.blue]
  }

  get strokeColor() {
    return new Color(...this.member.strokeColor)
  }

  set strokeColor(color) {
    this.member.strokeColor = [color.red, color.green, color.blue]
  }

  get strokeWidth() {
    return this.member.strokeWidth
  }

  // The stroke and closing the shape change its box:
  set strokeWidth(strokeWidth) {
    this.member.strokeWidth = Number(strokeWidth)
    setVertexList(this.member, this.member.vertexList)
  }

  get fillMode() {
    return symbol(this.member.fillMode)
  }

  set fillMode(fillMode) {
    this.member.fillMode = fillMode.name
  }

  get closed() {
    return this.member.closed
  }

  set closed(closed) {
    this.member.closed = !!closed
    setVertexList(this.member, this.member.vertexList)
  }

  get text() {
    return this.member.text
  }

  // New text takes the style and format of the text's start, and puts the
  // caret after it:
  set text(text) {
    const { runs, paragraphs } = this.member
    this.member.text = String(text)
    this.member.selection = null
    if (runs) {
      this.member.runs = [{ ...runs[0], position: 0 }]
      this.member.paragraphs = [{ ...paragraphs[0], position: 0 }]
    }
  }

  get color() {
    return new Color(...this.member.runs[0].color)
  }

  set color(color) {
    this.setChunkProperty(0, Infinity, 'color', color)
  }

  get bgColor() {
    return new Color(...this.member.bgColor)
  }

  set bgColor(color) {
    this.member.bgColor = [color.red, color.green, color.blue]
  }

  // Lingo reads the font of the first character, and sets it for all, also
  // for text that is yet to come:
  get font() {
    return this.member.runs[0].font
  }

  set font(font) {
    this.setChunkProperty(0, Infinity, 'font', font)
  }

  get fontSize() {
    return this.member.runs[0].size
  }

  set fontSize(size) {
    this.setChunkProperty(0, Infinity, 'fontSize', size)
  }

  // Fields give their styles as text like "bold,italic", text members as
  // lists of symbols:
  get fontStyle() {
    const [run] = this.member.runs
    const styles = fontStyles.filter(style => run[style])
    const names = styles.length > 0 ? styles : ['plain']
    return this.member.xtraName === 'text'
      ? LingoList.from(names, symbol)
      : names.join(',')
  }

  set fontStyle(style) {
    this.setChunkProperty(0, Infinity, 'fontStyle', style)
  }

  // Lingo styles chunks of text, as `member.line[2].color = c`, in runs of
  // their own:
  setChunkProperty(start, end, name, value) {
    const style =
      name === 'color'
        ? { color: [value.red, value.green, value.blue] }
        : name === 'font'
          ? { font: string(value) }
          : name === 'fontSize'
            ? { size: Number(value) }
            : name === 'fontStyle'
              ? getFontStyle(value)
              : null
    if (style) {
      this.member.runs = styleRuns(this.member, start, end, style)
    } else {
      throw new Error(`Unsupported chunk property: '${name}'.`)
    }
  }

  charPosToLoc(position) {
    return point(
      ...getCharLoc(this.member, position, name => this.movie.getFont(name))
    )
  }

  // Lingo reads paragraph formats from the first, and sets them for all:
  get alignment() {
    return this.member.paragraphs[0].alignment
  }

  set alignment(alignment) {
    this.member.paragraphs = this.member.paragraphs.map(paragraph => ({
      ...paragraph,
      alignment: string(alignment)
    }))
  }

  get fixedLineSpace() {
    return this.member.paragraphs[0].fixedLineSpace
  }

  set fixedLineSpace(fixedLineSpace) {
    this.member.paragraphs = this.member.paragraphs.map(paragraph => ({
      ...paragraph,
      fixedLineSpace: Number(fixedLineSpace)
    }))
  }

  get editable() {
    return this.member.editable
  }

  set editable(editable) {
    this.member.editable = !!editable
  }

  get autoTab() {
    return this.member.autoTab
  }

  set autoTab(autoTab) {
    this.member.autoTab = !!autoTab
  }

  get scrollTop() {
    return this.member.scrollTop ?? 0
  }

  set scrollTop(scrollTop) {
    this.member.scrollTop = Number(scrollTop)
  }

  // Whether a checkbox or radio button is checked:
  get hilite() {
    return this.member.hilite
  }

  set hilite(hilite) {
    this.member.hilite = isTrue(hilite)
  }

  // The range of the field's text that `hilite` selected, if any:
  get selection() {
    return this.member.selection ?? null
  }

  set selection(selection) {
    this.member.selection = selection
  }

  get fileName() {
    return this.member.fileName ?? ''
  }

  // Flash members link to files the movie fetched from the net:
  set fileName(fileName) {
    const swf = this.movie.files.get(String(fileName))
    if (swf) {
      this.member.fileName = String(fileName)
      this.member.swf = swf
      const [left, top, right, bottom] = readSwf(swf).rect
      Object.assign(this.member, {
        rect: [left, top, right, bottom],
        width: right - left,
        height: bottom - top
      })
    } else {
      throw new Error(`Unable to link to unloaded file: '${fileName}'.`)
    }
  }

  get scale() {
    return this.member.scale
  }

  set scale(scale) {
    this.member.scale = Number(scale)
  }

  // Flash members and vector shapes fit into their sprites by it:
  get scaleMode() {
    return symbol(this.member.scaleMode)
  }

  set scaleMode(scaleMode) {
    this.member.scaleMode = scaleMode.name
  }

  // Film loops hand out copies of their scores, and take the stage's size
  // with new ones:
  get media() {
    return new Media(this.member.score.clone(), this.member.rect)
  }

  set media({ score, rect }) {
    Object.assign(this.member, createFilmLoop(score.clone(), rect))
  }

  // Flash members and vector shapes draw over all sprites when set:
  get directToStage() {
    return this.member.directToStage
  }

  set directToStage(directToStage) {
    this.member.directToStage = isTrue(directToStage)
  }

  // Flash members take clicks on their shapes, or anywhere in their box:
  get clickMode() {
    return symbol(this.member.clickMode)
  }

  set clickMode(clickMode) {
    this.member.clickMode = clickMode.name
  }

  erase() {
    this.movie.removeMember(this.member)
  }
}

// The vertices of a curve as points, written back to the shape as Lingo sets
// them:
class CurveVertices extends LingoList {
  constructor(member, vertices) {
    super(...vertices.map(({ vertex }) => point(...vertex)))
    this.member = member
    this.vertices = vertices
  }

  setAt(index, value) {
    super.setAt(index, value)
    this.vertices[index - 1].vertex = [Number(value.locH), Number(value.locV)]
    setVertexList(this.member, this.member.vertexList)
  }
}

// Points may come in as lists:
function getCoordinates(point) {
  return Array.from(point.getValues?.() ?? point, Number)
}

// Font styles come as lists of symbols, or for fields as text:
function getFontStyle(style) {
  const names =
    typeof style === 'string'
      ? style.split(',').map(name => name.trim())
      : Array.from(style, ({ name }) => name)
  return Object.fromEntries(
    fontStyles.map(style => [style, names.includes(style)])
  )
}
