import { point, rect, symbol } from '../lingo/values.js'

const members = new WeakMap()

// A cast member as Lingo sees it, around the disassembled member's data. Each
// member has one, so Lingo can compare them:
export class Member {
  static get(movie, data) {
    let member = members.get(data)
    if (!member) {
      member = new Member(movie, data)
      members.set(data, member)
    }
    return member
  }

  constructor(movie, data) {
    this.movie = movie
    this.data = data
  }

  get name() {
    return this.data.name
  }

  get number() {
    return (this.data.castLib - 1) * 65536 + this.data.slot
  }

  get memberNum() {
    return this.data.slot
  }

  get castLibNum() {
    return this.data.castLib
  }

  get type() {
    return symbol(this.data.type)
  }

  get width() {
    const [left, , right] = this.data.rect ?? [0, 0, 0, 0]
    return right - left
  }

  get height() {
    const [, top, , bottom] = this.data.rect ?? [0, 0, 0, 0]
    return bottom - top
  }

  get rect() {
    return rect(0, 0, this.width, this.height)
  }

  // Sprites draw from the data, so a new registration point moves them:
  get regPoint() {
    return point(...(this.data.regPoint ?? [0, 0]))
  }

  set regPoint(regPoint) {
    this.data.regPoint = [regPoint.locH, regPoint.locV]
  }
}
