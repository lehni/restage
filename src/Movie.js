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
}

function getMemberKey(slot, castLib) {
  return castLib * 0x10000 + slot
}
