import { Container } from './Container.js'
import { decodeMember } from './members.js'
import { parseConfig } from './config.js'
import { Score } from './Score.js'

export class Movie {
  constructor(bytes) {
    this.container = new Container(bytes)
    this.config = parseConfig(
      this.container.getFirst('DRCF') || this.container.getFirst('VWCF')
    )
    // Members in cast and slot order, those without a slot (unused leftovers)
    // last:
    const getOrder = ({ castLib, slot }) => (
      slot === null ? Infinity : getLocationKey(slot, castLib)
    )
    this.members = this.container
      .getResources('CASt')
      .map(({ index }) => decodeMember(this.container, index))
      .sort((a, b) => getOrder(a) - getOrder(b))
    this.membersByLocation = new Map(
      this.members
        .filter(member => member.slot !== null)
        .map(member => [getLocationKey(member.slot, member.castLib), member])
    )
    this.score = new Score(this)
  }

  getMember(slot, castLib = 1) {
    return this.membersByLocation.get(getLocationKey(slot, castLib))
  }
}

function getLocationKey(slot, castLib) {
  return castLib * 0x10000 + slot
}
