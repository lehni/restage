import { point, rect, symbol } from '../lingo/values.js'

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
    return symbol(this.member.type)
  }

  get width() {
    const [left, , right] = this.member.rect ?? [0, 0, 0, 0]
    return right - left
  }

  get height() {
    const [, top, , bottom] = this.member.rect ?? [0, 0, 0, 0]
    return bottom - top
  }

  get rect() {
    return rect(0, 0, this.width, this.height)
  }

  // Sprites draw from the member, so a new registration point moves them:
  get regPoint() {
    return point(...(this.member.regPoint ?? [0, 0]))
  }

  set regPoint(regPoint) {
    this.member.regPoint = [regPoint.locH, regPoint.locV]
  }
}
