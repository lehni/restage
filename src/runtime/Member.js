import {
  Color,
  LingoList,
  point,
  propList,
  rect,
  symbol
} from '../lingo/values.js'
import { getShapeBox, getShapeSize, setVertexList } from '../vectorShapes.js'

const members = new WeakMap()

// A cast member as Lingo sees it, around the disassembled member. Each member
// has one, so Lingo can compare them:
export class Member {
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

  get number() {
    return (this.member.castLib - 1) * 65536 + this.member.slot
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

  get height() {
    const [, top, , bottom] = this.getBox()
    return bottom - top
  }

  get rect() {
    return rect(0, 0, this.width, this.height)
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
    } else {
      this.member.regPoint = [regPoint.locH, regPoint.locV]
    }
  }

  get centerRegPoint() {
    return this.member.centerRegPoint
  }

  set centerRegPoint(centerRegPoint) {
    this.member.centerRegPoint = !!centerRegPoint
    setVertexList(this.member, this.member.vertexList)
  }

  // Vertices are property lists of points, `handle1` and `handle2` relative
  // to their vertex. Points may come in as lists:
  get vertexList() {
    return LingoList.from(this.member.vertexList, vertex =>
      propList(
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
        Object.fromEntries(
          vertex.entries.map(([key, value]) => [
            key.name,
            Array.from(value.getValues?.() ?? value, Number)
          ])
        )
      )
    )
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

  set strokeWidth(strokeWidth) {
    this.member.strokeWidth = Number(strokeWidth)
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
  }

  erase() {
    this.movie.removeMember(this.member)
  }
}
