import { getSpriteBox, getSpriteColor, getSpriteImage } from '../sprites.js'
import { isInsideShapes, readSwf } from '../swf.js'
import { Color, LingoList, point, rect } from '../lingo/values.js'
import { Member } from './Member.js'

// A sprite channel as Lingo sees it. Its state has the shape of the score's
// sprite records, so it draws like a score frame. Names the sprite doesn't
// know go to its behaviours: `sprite(1).pCount` reads a behaviour's property.
export class Sprite {
  constructor(movie, channel) {
    this.movie = movie
    this.channel = channel
    this.puppet = false
    this.scriptInstanceList = new LingoList()
    this.image = null
    this.imageKey = null
    this.reset(null)
    return new Proxy(this, {
      get(target, key, receiver) {
        if (typeof key === 'symbol' || key in target) {
          return Reflect.get(target, key, receiver)
        } else {
          const instance = target.getInstance(key)
          const value = instance?.[key]
          return typeof value === 'function' ? value.bind(instance) : value
        }
      },

      set(target, key, value, receiver) {
        if (typeof key === 'symbol' || key in target) {
          return Reflect.set(target, key, value, receiver)
        } else {
          const instance = target.getInstance(key)
          if (instance) {
            instance[key] = value
            return true
          } else {
            throw new Error(`Unknown sprite property: '${key}'.`)
          }
        }
      }
    })
  }

  // Load a score record, or empty the channel with `null`:
  reset(record) {
    this.state = {
      member: null,
      ink: 0,
      // Black on white in the Mac system palette:
      foreColor: 255,
      backColor: 0,
      loc: [0, 0],
      width: 0,
      height: 0,
      blend: 100,
      lineSize: 0,
      flipH: false,
      flipV: false,
      rotation: 0,
      stretch: false,
      ...record,
      // Visibility belongs to the channel, not to the sprite in it:
      visible: this.state?.visible ?? true,
      locZ: this.channel,
      cursor: 0
    }
  }

  getInstance(key) {
    return this.scriptInstanceList.find(instance => key in instance)
  }

  getMemberData() {
    const { member } = this.state
    return member
      ? this.movie.getMember(member.slot, member.castLib)
      : undefined
  }

  // The drawn image, made again only when what it depends on changes:
  getImage() {
    const { member, ink, foreColor, backColor } = this.state
    const key = JSON.stringify([member, ink, foreColor, backColor])
    if (key !== this.imageKey) {
      this.image = getSpriteImage(this.movie, this.state)
      this.imageKey = key
    }
    return this.image
  }

  // Whether the sprite takes a click at `loc`: inside its box, turned back by
  // its rotation and flips, and with matte or background transparent ink on
  // a pixel the image keeps, or on a Flash movie's shapes:
  hitTest(loc) {
    const member = this.getMemberData()
    let isHit = false
    if (this.state.visible && member) {
      const box = getSpriteBox(this.movie, this.state)
      const { left, top, width, height, origin, rotation, flipH, flipV } = box
      const angle = -rotation * Math.PI / 180
      const dx = loc.locH - left - origin[0]
      const dy = loc.locV - top - origin[1]
      const x = (
        origin[0] +
        (dx * Math.cos(angle) - dy * Math.sin(angle)) * (flipH ? -1 : 1)
      )
      const y = (
        origin[1] +
        (dx * Math.sin(angle) + dy * Math.cos(angle)) * (flipV ? -1 : 1)
      )
      if (x >= 0 && x < width && y >= 0 && y < height) {
        const hasTransparentInk = [8, 36].includes(this.state.ink)
        if (member.type === 'bitmap' && hasTransparentInk) {
          const image = this.getImage()
          const pixelX = Math.floor(x * image.width / width)
          const pixelY = Math.floor(y * image.height / height)
          isHit = image.rgba[(pixelY * image.width + pixelX) * 4 + 3] > 0
        } else if (member.xtraName === 'flash' && hasTransparentInk) {
          const { rect, shapes } = readSwf(member.swf)
          const [left, top, right, bottom] = rect
          isHit = isInsideShapes(
            shapes,
            left + x * (right - left) / width,
            top + y * (bottom - top) / height
          )
        } else {
          isHit = true
        }
      }
    }
    return isHit
  }

  valueOf() {
    return this.channel
  }

  get spriteNum() {
    return this.channel
  }

  get member() {
    const member = this.getMemberData()
    return member && Member.get(this.movie, member)
  }

  set member(member) {
    this.setMemberData(member?.member ?? null)
  }

  get memberNum() {
    return this.state.member?.slot ?? 0
  }

  set memberNum(slot) {
    const castLib = this.state.member?.castLib ?? 1
    this.setMemberData(slot ? this.movie.getMember(slot, castLib) : null)
  }

  setMemberData(member) {
    const { state } = this
    state.member = member && { castLib: member.castLib, slot: member.slot }
    // Bitmaps and Flash movies take their member's size unless stretched:
    if (
      (member?.type === 'bitmap' || member?.xtraName === 'flash') &&
      !state.stretch
    ) {
      state.width = member.width
      state.height = member.height
    }
  }

  get loc() {
    return point(...this.state.loc)
  }

  // Sprites sit on whole pixels. Director rounds positions: truncating them
  // would move parts a pixel off Lego's grid where the scroll offset comes
  // out a hair below a whole number:
  set loc(loc) {
    this.state.loc = [toPixel(loc.getAt(1)), toPixel(loc.getAt(2))]
  }

  get locH() {
    return this.state.loc[0]
  }

  set locH(locH) {
    this.state.loc = [toPixel(locH), this.state.loc[1]]
  }

  get locV() {
    return this.state.loc[1]
  }

  set locV(locV) {
    this.state.loc = [this.state.loc[0], toPixel(locV)]
  }

  get rect() {
    if (this.getMemberData()) {
      const { left, top, width, height } = getSpriteBox(this.movie, this.state)
      return rect(left, top, left + width, top + height)
    } else {
      const [locH, locV] = this.state.loc
      return rect(locH, locV, locH, locV)
    }
  }

  // Shapes sit at their top left corner, bitmaps stretch around their
  // registration point:
  set rect(rect) {
    const { state } = this
    const member = this.getMemberData()
    const [left, top, right, bottom] = rect.getValues().map(toPixel)
    state.width = right - left
    state.height = bottom - top
    if (member?.type === 'bitmap') {
      const [regH, regV] = member.regPoint
      state.stretch = true
      state.loc = [
        toPixel(left + regH * state.width / member.width),
        toPixel(top + regV * state.height / member.height)
      ]
    } else {
      state.loc = [left, top]
    }
  }

  get left() {
    return this.rect.left
  }

  get top() {
    return this.rect.top
  }

  get right() {
    return this.rect.right
  }

  get bottom() {
    return this.rect.bottom
  }

  get width() {
    return this.rect.width
  }

  // Bitmaps stretch around their registration point, shapes from their top
  // left corner:
  set width(width) {
    this.state.width = toPixel(width)
    this.state.stretch = true
  }

  get height() {
    return this.rect.height
  }

  set height(height) {
    this.state.height = toPixel(height)
    this.state.stretch = true
  }

  get visible() {
    return this.state.visible
  }

  set visible(visible) {
    this.state.visible = !!visible
  }

  get editable() {
    return this.state.editable
  }

  set editable(editable) {
    this.state.editable = !!editable
  }

  get locZ() {
    return this.state.locZ
  }

  // Layers are whole numbers, as Director rounds what it is given:
  set locZ(locZ) {
    this.state.locZ = Math.round(Number(locZ))
  }

  get ink() {
    return this.state.ink
  }

  set ink(ink) {
    this.state.ink = ink
  }

  get blend() {
    return this.state.blend
  }

  set blend(blend) {
    this.state.blend = blend
  }

  get color() {
    return new Color(...getSpriteColor(this.movie, this.state.foreColor))
  }

  set color(color) {
    this.state.foreColor = [color.red, color.green, color.blue]
  }

  get bgColor() {
    return new Color(...getSpriteColor(this.movie, this.state.backColor))
  }

  set bgColor(color) {
    this.state.backColor = [color.red, color.green, color.blue]
  }

  get foreColor() {
    return this.state.foreColor
  }

  set foreColor(index) {
    this.state.foreColor = index
  }

  get backColor() {
    return this.state.backColor
  }

  set backColor(index) {
    this.state.backColor = index
  }

  get cursor() {
    return this.state.cursor
  }

  set cursor(cursor) {
    this.state.cursor = cursor
  }

  get flipH() {
    return this.state.flipH
  }

  set flipH(flipH) {
    this.state.flipH = !!flipH
  }

  get flipV() {
    return this.state.flipV
  }

  set flipV(flipV) {
    this.state.flipV = !!flipV
  }

  get rotation() {
    return this.state.rotation
  }

  set rotation(rotation) {
    this.state.rotation = rotation
  }
}

function toPixel(value) {
  return Math.round(Number(value))
}
