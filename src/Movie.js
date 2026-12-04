import { Container } from './Container.js'
import { decodeMember } from './members.js'
import { readConfig } from './config.js'
import { Score } from './Score.js'

export class Movie {
  constructor(bytes) {
    this.container = new Container(bytes)
    this.config = readConfig(
      this.container.getFirst('DRCF') || this.container.getFirst('VWCF')
    )
    // Members in cast and slot order, those without a slot (unused leftovers)
    // last:
    const getOrder = ({ castLib, slot }) =>
      slot === null ? Infinity : getMemberKey(slot, castLib)
    this.members = this.container
      .getResources('CASt')
      .map(({ index }) => decodeMember(this.container, index))
      .sort((a, b) => getOrder(a) - getOrder(b))
    this.membersByKey = new Map(
      this.members
        .filter(member => member.slot !== null)
        .map(member => [getMemberKey(member.slot, member.castLib), member])
    )
    this.score = new Score(this)
  }

  getMember(slot, castLib = 1) {
    return this.membersByKey.get(getMemberKey(slot, castLib))
  }

  // Text names its fonts as their members are named, without case:
  getFont(name) {
    const key = name.toLowerCase()
    return this.members.find(
      member => member.font && member.name.toLowerCase() === key
    )?.font
  }

  // Put a member into the first free slot of its cast library:
  addMember(member) {
    let slot = 1
    while (this.getMember(slot, member.castLib)) {
      slot++
    }
    member.slot = slot
    this.members.push(member)
    this.membersByKey.set(getMemberKey(slot, member.castLib), member)
    return member
  }

  removeMember(member) {
    const index = this.members.indexOf(member)
    if (index !== -1) {
      this.members.splice(index, 1)
      this.membersByKey.delete(getMemberKey(member.slot, member.castLib))
    }
  }
}

function getMemberKey(slot, castLib) {
  return castLib * 0x10000 + slot
}
