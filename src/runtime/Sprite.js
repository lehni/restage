import {
  getFlashRect,
  getSpriteBox,
  getSpriteColor,
  getSpriteImage,
  getTextInset,
  hasOwnSize
} from '../sprites.js'
import { FlashMovie } from './FlashMovie.js'
import { getPositionAt } from '../editing.js'
import { convertDirectorText, convertFlashText } from '../bytes.js'
import { invertPoint, transformRect } from '../matrix.js'
import {
  Color,
  LingoList,
  ScriptObject,
  isTrue,
  point,
  rect,
  string,
  symbol,
  symbolP
} from '../lingo/values.js'
import { Member, emptyMember } from './Member.js'
import { ownHandlers } from '../lingo/linkScripts.js'

// The fields of the score's records that sprite properties set, where they
// aren't the property itself. The loc's coordinates count apart:
const fieldsByProperty = {
  loc: ['locH', 'locV'],
  rect: ['locH', 'locV', 'width', 'height', 'stretch'],
  width: ['width', 'stretch'],
  height: ['height', 'stretch'],
  member: ['member', 'width', 'height'],
  memberNum: ['member', 'width', 'height'],
  color: ['foreColor'],
  bgColor: ['backColor']
}

// A sprite channel as Lingo sees it. Its state has the shape of the score's
// sprite records, so it draws like a score frame. Names the sprite doesn't
// know go to its behaviours: `sprite(1).pCount` reads a behaviour's property.
export class Sprite {
  static ilk = 'sprite'

  constructor(movie, channel) {
    this.movie = movie
    this.channel = channel
    this.isPuppet = false
    // The score's span the channel shows, null for none:
    this.spanId = null
    this.scriptInstanceList = new LingoList()
    this.image = null
    this.imageKey = null
    this.flash = null
    this.flashMember = null
    this.filmLoopSprites = null
    this.filmLoopScore = null
    // Flash sprites draw when they change, and take clicks on their buttons:
    this.static = false
    this.buttonsEnabled = true
    // Since Director MX 2004, properties of Flash sprites that no behaviour
    // has are the movie's variables:
    this.propDirectAccess = true
    this.reset(null)
    const isFlashVariable = key => (
      this.propDirectAccess &&
      !!this.getMemberData()?.swf &&
      this.getFlash().root.getVariable(key) !== undefined
    )
    return new Proxy(this, {
      get(target, key, receiver) {
        if (typeof key === 'symbol' || key in target) {
          return Reflect.get(target, key, receiver)
        } else if (!target.getInstance(key) && isFlashVariable(key)) {
          return target.getVariable(key)
        } else {
          const value = target.getInstance(key)?.[key]
          return typeof value === 'function'
            ? (...args) => target.callBehaviors(key, ...args)
            : value
        }
      },

      set(target, key, value, receiver) {
        if (typeof key === 'symbol' || key in target) {
          // Properties are accessors, the rest the sprite's own fields:
          if (!Object.hasOwn(target, key)) {
            for (const field of fieldsByProperty[key] ?? [key]) {
              target.changedFields.add(field)
            }
          }
          return Reflect.set(target, key, value, receiver)
        } else {
          const instance = target.getInstance(key)
          if (instance) {
            instance[key] = value
            return true
          } else if (isFlashVariable(key)) {
            target.setVariable(key, value)
            return true
          } else {
            throw new Error(`Unknown sprite property: '${key}'.`)
          }
        }
      }
    })
  }

  // Load a score record, or empty the channel with `null`, as a span begins:
  reset(record) {
    // What Lingo sets in the span, which the score's later frames leave be:
    this.changedFields = new Set()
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
      skew: 0,
      clickMode: null,
      scaleMode: null,
      directToStage: null,
      stretch: false,
      ...record,
      // Visibility belongs to the channel, not to the sprite in it:
      visible: this.state?.visible ?? true,
      locZ: this.channel,
      cursor: 0
    }
  }

  // Load the score's record of a later frame in the span:
  update(record) {
    const { state, changedFields } = this
    for (const [key, value] of Object.entries(record)) {
      if (key === 'loc') {
        state.loc = [
          changedFields.has('locH') ? state.loc[0] : value[0],
          changedFields.has('locV') ? state.loc[1] : value[1]
        ]
      } else if (!changedFields.has(key)) {
        state[key] = value
      }
    }
  }

  // What the score keeps of the sprite in its span, as recording writes it:
  getRecord(span) {
    const {
      member,
      ink,
      trails = false,
      stretch,
      foreColor,
      backColor,
      loc,
      width,
      height,
      blend,
      lineSize,
      flipH,
      flipV,
      editable = false,
      moveable = false,
      rotation,
      skew
    } = this.state
    return {
      channel: this.channel,
      span,
      member,
      type: 16,
      ink,
      trails,
      stretch,
      foreColor,
      backColor,
      loc,
      width,
      height,
      blend,
      lineSize,
      flipH,
      flipV,
      tweened: false,
      editable,
      moveable,
      rotation,
      skew
    }
  }

  getInstance(key) {
    return this.scriptInstanceList.find(instance => key in instance)
  }

  // Lingo's calls to a sprite's handler run on every behaviour that has it:
  callBehaviors(name, ...args) {
    calledSprites.push(this)
    try {
      return callHandlers([...this.scriptInstanceList], name, args)
    } finally {
      calledSprites.pop()
    }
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
    const { imageVersion } = this.getMemberData()
    const key = JSON.stringify([
      member,
      ink,
      foreColor,
      backColor,
      imageVersion
    ])
    if (key !== this.imageKey) {
      this.image = getSpriteImage(this.movie, this.state)
      this.imageKey = key
    }
    return this.image
  }

  // The Flash member playing in the sprite, started again when it changes:
  getFlash() {
    const member = this.getMemberData()
    if (member !== this.flashMember) {
      this.flash = new FlashMovie(member.swf)
      this.flashMember = member
    }
    return this.flash
  }

  // The sprites of the film loop in the sprite, in channels of their own,
  // which `tell` reaches. Film loops show their first frame and don't play:
  getFilmLoopSprites() {
    const member = this.getMemberData()
    if (member.score !== this.filmLoopScore) {
      const sprites = member.score.frames[0]?.sprites ?? []
      this.filmLoopSprites = sprites.map(record => {
        const sprite = new Sprite(this.movie, record.channel)
        sprite.reset(record)
        return sprite
      })
      this.filmLoopScore = member.score
    }
    return this.filmLoopSprites
  }

  // Flash sprites: variables are strings, frames numbers or labels:
  setVariable(name, value) {
    this.getFlash().root.setVariable(
      string(name),
      convertDirectorText(string(value))
    )
  }

  getVariable(name) {
    return convertFlashText(
      string(this.getFlash().root.getVariable(string(name)))
    )
  }

  goToFrame(frame) {
    this.getFlash().goToFrame(typeof frame === 'number' ? frame : string(frame))
  }

  get frame() {
    return this.getFlash().root.frame
  }

  set frame(frame) {
    this.goToFrame(frame)
  }

  get playing() {
    return this.getFlash().root.isPlaying
  }

  play() {
    this.getFlash().play()
  }

  stop() {
    this.getFlash().stop()
  }

  // Whether the mouse is over a button of the movie, as windows ask before
  // they let themselves be dragged:
  get mouseOverButton() {
    const { hoveredButton, pressedButton } = this.getFlash()
    return !!(pressedButton ?? hoveredButton)
  }

  setFlashProperty(target, property, value) {
    this.getFlash().setProperty(
      string(target),
      symbolP(property) ? property.name : string(property),
      Number(value)
    )
  }

  // Whether the sprite takes a click at `loc`: inside its box, turned back by
  // its matrix, and with matte ink on a pixel the image keeps, or
  // with matte or background transparent ink on a Flash movie's shapes unless
  // the sprite or its member takes clicks on its whole box:
  hitTest(loc) {
    const member = this.getMemberData()
    let isHit = false
    if (this.state.visible && member) {
      const { width, height } = getSpriteBox(this.movie, this.state)
      const [x, y] = this.getBoxPoint(loc)
      if (x >= 0 && x < width && y >= 0 && y < height) {
        const hasTransparentInk = [8, 36].includes(this.state.ink)
        if (member.type === 'bitmap' && this.state.ink === 8) {
          const image = this.getImage()
          const pixelX = Math.floor(x * image.width / width)
          const pixelY = Math.floor(y * image.height / height)
          isHit = image.rgba[(pixelY * image.width + pixelX) * 4 + 3] > 0
        } else if (
          member.xtraName === 'flash' &&
          (this.state.clickMode ?? member.clickMode) === 'opaque' &&
          hasTransparentInk
        ) {
          isHit = this.getFlash().hitTest(...this.getFlashPoint(loc))
        } else {
          isHit = true
        }
      }
    }
    return isHit
  }

  // A stage point in the sprite's box, undoing its matrix:
  getBoxPoint(loc) {
    const { matrix } = getSpriteBox(this.movie, this.state)
    return invertPoint(matrix, loc.locH, loc.locV)
  }

  // A stage point in the pixels of the sprite's Flash movie:
  getFlashPoint(loc) {
    const { width, height } = getSpriteBox(this.movie, this.state)
    const [x, y] = this.getBoxPoint(loc)
    const [left, top, right, bottom] = getFlashRect(
      this.getMemberData(),
      this.getFlash()
    )
    return [
      left + x * (right - left) / width,
      top + y * (bottom - top) / height
    ]
  }

  valueOf() {
    return this.channel
  }

  get puppet() {
    return this.isPuppet
  }

  // A released puppet goes back to the score, which gives it its sprite again
  // with the next frame:
  set puppet(puppet) {
    if (this.isPuppet && !puppet) {
      this.reset(null)
      this.spanId = null
      this.scriptInstanceList = new LingoList()
    }
    this.isPuppet = puppet
  }

  get spriteNum() {
    return this.channel
  }

  get member() {
    return Member.get(this.movie, this.getMemberData() ?? emptyMember)
  }

  // Director 4's Lingo gives members by their number in the first cast:
  set member(member) {
    this.setMemberData(
      typeof member === 'number'
        ? this.movie.getMember(member, 1)
        : typeof member === 'string'
          ? this.movie.findMember(member)
          : member?.member ?? null
    )
  }

  get castLibNum() {
    return this.state.member?.castLib ?? 0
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
    // Members with a size of their own give it unless stretched:
    if (member && hasOwnSize(member) && !state.stretch) {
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

  // The position in a field's text nearest to a point on the stage:
  getTextPosition({ locH, locV }) {
    const { left, top } = this.rect
    const member = this.getMemberData()
    const { scrollTop = 0 } = member
    const [insetX, insetY] = getTextInset(member)
    return getPositionAt(
      this.member.layoutText().lines,
      locH - left - insetX,
      locV - top - insetY + scrollTop
    )
  }

  // Turned sprites are bounded by their turned box, on whole pixels:
  get rect() {
    if (this.getMemberData()) {
      const { width, height, matrix } = getSpriteBox(this.movie, this.state)
      return rect(...transformRect(matrix, [0, 0, width, height]).map(toPixel))
    } else {
      const [locH, locV] = this.state.loc
      return rect(locH, locV, locH, locV)
    }
  }

  // Shapes sit at their top left corner, members with a size of their own
  // stretch around their registration point:
  set rect(rect) {
    const { state } = this
    const member = this.getMemberData()
    const [left, top, right, bottom] = rect.getValues().map(toPixel)
    state.width = right - left
    state.height = bottom - top
    if (member && hasOwnSize(member)) {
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

  // The sprite's own size, whatever its rotation:
  get width() {
    return this.getMemberData()
      ? getSpriteBox(this.movie, this.state).width
      : 0
  }

  // Bitmaps stretch around their registration point, shapes from their top
  // left corner:
  set width(width) {
    this.state.width = toPixel(width)
    this.state.stretch = true
  }

  get height() {
    return this.getMemberData()
      ? getSpriteBox(this.movie, this.state).height
      : 0
  }

  set height(height) {
    this.state.height = toPixel(height)
    this.state.stretch = true
  }

  // The member's, until the sprite has its own:
  get scaleMode() {
    return symbol(this.state.scaleMode ?? this.getMemberData()?.scaleMode)
  }

  set scaleMode(scaleMode) {
    this.state.scaleMode = scaleMode.name
  }

  get directToStage() {
    return this.state.directToStage ?? !!this.getMemberData()?.directToStage
  }

  set directToStage(directToStage) {
    this.state.directToStage = isTrue(directToStage)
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
    this.state.blend = Number(blend)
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

  get lineSize() {
    return this.state.lineSize
  }

  set lineSize(lineSize) {
    this.state.lineSize = Number(lineSize)
  }

  get rotation() {
    return this.state.rotation
  }

  set rotation(rotation) {
    this.state.rotation = Number(rotation)
  }

  // Flash sprites take clicks as their member does, unless Lingo sets their
  // own click mode:
  get clickMode() {
    return symbol(this.state.clickMode ?? this.getMemberData().clickMode)
  }

  set clickMode(clickMode) {
    this.state.clickMode = clickMode.name
  }

  get skew() {
    return this.state.skew
  }

  set skew(skew) {
    this.state.skew = Number(skew)
  }
}

function toPixel(value) {
  return Math.round(Number(value))
}

// The sprites that Lingo's calls run in, the innermost last:
const calledSprites = []

// The innermost sprite whose call runs while a behaviour of it is called:
export function getCalledSprite(behavior) {
  return calledSprites.findLast(sprite =>
    sprite.scriptInstanceList.includes(behavior)
  )
}

// Behaviours run their handlers in turn, giving the first one's result:
export function callHandlers(behaviors, name, args) {
  return behaviors
    .map(behavior => [behavior, getHandler(behavior, name)])
    .filter(([, handler]) => handler)
    .map(([behavior, handler]) => handler.apply(behavior, args))[0]
}

// Handlers are what scripts define, not what all their objects have:
export function getHandler(object, name) {
  const handler = (object[ownHandlers] ?? object)[name]
  return typeof handler === 'function' && !(name in ScriptObject.prototype)
    ? handler
    : null
}
