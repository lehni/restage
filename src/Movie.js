import { Container } from './Container.js'
import { decodeMember } from './members.js'
import { readConfig } from './config.js'
import { Score } from './Score.js'
import { readCompiledScripts } from './lingo/bytecode.js'
import { decompileScript } from './lingo/decompile.js'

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
    // Shockwave movies only keep the compiled scripts:
    const sourceless = this.members.filter(
      member => member.type === 'script' && !member.source
    )
    if (sourceless.length) {
      const compiledScripts = readCompiledScripts(this)
      for (const member of sourceless) {
        member.source = decompileScript(compiledScripts.get(member))
      }
    }
    this.membersByKey = new Map(
      this.members
        .filter(member => member.slot !== null)
        .map(member => [getMemberKey(member.slot, member.castLib), member])
    )
    this.score = new Score(
      this.container.getFirst('VWSC'),
      this.container.getFirst('VWLB')
    )
    // The files fetched from the net while the movie plays, by URL, as
    // Director's cache keeps them for members to link to:
    this.files = new Map()
  }

  getMember(slot, castLib = 1) {
    return this.membersByKey.get(getMemberKey(slot, castLib))
  }

  // Lingo names members without case, in any cast library unless it names
  // one:
  findMember(name, castLib) {
    const key = name.toLowerCase()
    return this.members.find(
      member => (
        member.slot !== null &&
        member.name.toLowerCase() === key &&
        (castLib === undefined || member.castLib === castLib)
      )
    )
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
