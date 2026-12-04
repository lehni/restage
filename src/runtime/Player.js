import { compileScripts } from '../lingo/compile.js'
import {
  createInstance,
  linkScripts,
  newObject
} from '../lingo/linkScripts.js'
import { createVectorShape } from '../vectorShapes.js'
import { getCharLoc } from '../texts.js'
import {
  LingoList,
  LingoSymbol,
  point,
  rect,
  settings,
  string,
  symbol,
  value
} from '../lingo/values.js'
import { CastLib } from './CastLib.js'
import { FileIO, createStorage } from './FileIO.js'
import { Member } from './Member.js'
import { Sprite } from './Sprite.js'

// The Xtras Lingo can make instances of, with `new(xtra "name")`:
const xtras = { fileio: FileIO }

// What handlers return when they `pass` the event on:
const pass = Symbol('pass')

// A sprite takes the mouse when a behaviour of it handles one of these:
const mouseEvents = [
  'mouseDown', 'mouseUp', 'mouseUpOutside', 'mouseEnter', 'mouseLeave',
  'mouseWithin', 'rightMouseDown', 'rightMouseUp'
]

// Sprites without mouse handlers let clicks through, as Director's inactive
// sprites do:
function isActive(sprite) {
  return sprite.scriptInstanceList.some(behavior =>
    mouseEvents.some(
      name => typeof behavior[name] === 'function'
    )
  )
}

// A second click within the Mac's double-click time and a few pixels of the
// first is a double click:
const doubleClickTime = 500
// Steps a pausing handler may take where it can't pause, before we stop it
// rather than freeze the page:
const maxSteps = 100000
const doubleClickDistance = 4

// Director's cursor numbers as CSS cursors:
const cursors = {
  [-1]: 'default',
  0: 'default',
  1: 'text',
  2: 'crosshair',
  4: 'wait',
  200: 'none',
  260: 'grab',
  280: 'pointer',
  290: 'grabbing',
  291: 'no-drop'
}

// A playing movie: its linked scripts, its sprites and the frame loop that
// sends them Director's events.
export class Player {
  static async load(movie, options = {}) {
    const player = new Player(movie, options)
    const { lingo, scripts, missing } = await linkScripts(
      compileScripts(movie.members.filter(member => member.type === 'script')),
      player.createEnvironment()
    )
    player.lingo = lingo
    player.scripts = scripts
    player.missing = missing
    return player
  }

  constructor(
    movie,
    {
      render = () => {},
      alert = console.log,
      storage = createStorage(),
      moviePath = '',
      saveFile = () => {},
      openFile = () => Promise.resolve(null)
    } = {}
  ) {
    this.movie = movie
    this.render = render
    this.alert = alert
    this.storage = storage
    this.moviePath = moviePath
    this.saveFile = saveFile
    this.openFile = openFile
    // The files the user saves and opens, while the movie plays:
    this.userFiles = createStorage()
    this.sprites = []
    this.spansById = new Map(movie.score.spans.map(span => [span.id, span]))
    this.spanIds = []
    this.frame = 0
    this.nextFrame = null
    this.frameScript = null
    this.actorList = new LingoList()
    this.cursorValue = 0
    this.castLibs = movie.container.casts.map(cast => new CastLib(movie, cast))
    this.isMouseDown = false
    this.clickedSprite = null
    this.hoveredSprite = null
    this.mouseLoc = [0, 0]
    this.clickLoc = [0, 0]
    this.clickTime = -Infinity
    this.isDoubleClick = false
    this.keys = { key: '', keyCode: 0 }
    this.focusedChannel = null
    this.modifiers = {}
    this.startTime = Date.now()
    // Member names are found without case, the first of a name wins:
    this.membersByName = new Map()
    for (const member of movie.members) {
      const key = member.name.toLowerCase()
      if (member.slot !== null && !this.membersByName.has(key)) {
        this.membersByName.set(key, member)
      }
    }
  }

  // Play one frame. Leaving the previous one sends `exitFrame` and follows
  // `go()`; the last frame holds:
  tick() {
    if (this.task) {
      this.resumeTask()
    } else {
      const isFirst = this.frame === 0
      if (isFirst) {
        this.frame = 1
        this.callHandler(this.lingo.movie, 'prepareMovie')
      } else {
        // A `go` in this frame skips its exitFrame, as in Director:
        if (this.nextFrame === null) {
          this.sendFrameEvent('exitFrame')
        }
        this.frame = (
          this.nextFrame ??
          Math.min(
            this.frame + 1,
            this.movie.score.frames.length
          )
        )
      }
      this.nextFrame = null
      this.enterSpans()
      for (const actor of [...this.actorList]) {
        this.callHandler(actor, 'stepFrame')
      }
      this.sendFrameEvent('prepareFrame')
      if (isFirst) {
        this.callHandler(this.lingo.movie, 'startMovie')
      }
      this.sendFrameEvent('enterFrame')
    }
    this.render()
  }

  start() {
    const interval = 1000 / this.movie.config.frameRate
    let last = 0
    // Ask for the next frame first, so an error in this one doesn't end the
    // movie:
    const step = time => {
      this.animationFrame = requestAnimationFrame(step)
      if (time - last >= interval) {
        last = time
        this.tick()
      }
    }
    this.animationFrame = requestAnimationFrame(step)
  }

  // Stop the movie as Director does when it quits: the sprites end, then the
  // movie:
  stop() {
    if (this.animationFrame !== undefined) {
      cancelAnimationFrame(this.animationFrame)
    }
    for (const sprite of Object.values(this.sprites)) {
      this.sendToSprite(sprite, 'endSprite')
    }
    if (this.frameScript) {
      this.callHandler(this.frameScript, 'endSprite')
    }
    this.callHandler(this.lingo.movie, 'stopMovie')
  }

  // End the sprites whose span is over and begin the new ones, in channel
  // order, the frame script last. Puppets keep what Lingo gave them:
  enterSpans() {
    const { script, sprites } = this.movie.score.frames[this.frame - 1]
    const recordsByChannel = new Map(
      sprites.map(record => [record.channel, record])
    )
    const { channelCount } = this.movie.score
    const begun = []
    for (let channel = 1; channel <= channelCount; channel++) {
      const record = recordsByChannel.get(channel)
      const spanId = record?.span ?? null
      if (spanId !== (this.spanIds[channel] ?? null)) {
        this.spanIds[channel] = spanId
        const sprite = this.getSprite(channel)
        if (!sprite.puppet) {
          this.sendToSprite(sprite, 'endSprite')
          sprite.reset(record ?? null)
          sprite.scriptInstanceList = LingoList.from(
            record
              ? this.spansById
                  .get(spanId)
                  .behaviors.map(behavior =>
                    this.createBehavior(behavior, channel)
                  )
              : []
          )
          if (record) {
            begun.push(sprite)
          }
        }
      }
    }
    const frameSpanId = script?.span ?? null
    if (frameSpanId !== (this.spanIds[0] ?? null)) {
      this.spanIds[0] = frameSpanId
      if (this.frameScript) {
        this.callHandler(this.frameScript, 'endSprite')
      }
      this.frameScript = script
        ? this.createBehavior({ member: script.member, parameters: null }, 0)
        : null
      begun.push(this.frameScript)
    }
    for (const target of begun) {
      if (target instanceof Sprite) {
        this.sendToSprite(target, 'beginSprite')
      } else if (target) {
        this.callHandler(target, 'beginSprite')
      }
    }
  }

  // A score behaviour: its property defaults, then the score's parameters:
  createBehavior({ member, parameters }, channel) {
    const { name } = this.movie.getMember(member.slot, member.castLib)
    const Script = this.scripts[name.toLowerCase()]
    const behavior = createInstance(Script)
    const setProperty = (key, propertyValue) => {
      const property = Object.keys(behavior).find(
        other => other.toLowerCase() === key.name.toLowerCase()
      )
      behavior[property ?? key.name] = propertyValue
    }
    const descriptions = behavior.getPropertyDescriptionList?.()
    for (const [key, description] of descriptions?.entries ?? []) {
      setProperty(key, description.getaProp(symbol('default')))
    }
    if (parameters) {
      for (const [key, parameter] of value(parameters).entries) {
        setProperty(key, parameter)
      }
    }
    behavior.spriteNum = channel
    return behavior
  }

  // Sprites are found by their number, or by themselves:
  getSprite(spriteOrChannel) {
    const channel = Number(spriteOrChannel)
    if (channel < 1 || channel > this.movie.score.channelCount) {
      throw new Error(`Invalid sprite number: ${channel}.`)
    }
    return (this.sprites[channel] ??= new Sprite(this.movie, channel))
  }

  // Call a handler if the target has it; an error is logged and the movie
  // plays on:
  callHandler(target, name, ...args) {
    const handler = target?.[name]
    if (typeof handler === 'function') {
      try {
        const result = handler.apply(target, args)
        if (result === pass) {
          return false
        } else if (typeof result?.next === 'function') {
          this.startTask(result, name)
        }
      } catch (error) {
        const scriptName =
          target === this.lingo.movie
            ? 'movie'
            : target.constructor.name
        console.error(`${scriptName}.${name}: ${error.message}`, error)
      }
      return true
    } else {
      return false
    }
  }

  // A handler that pauses becomes the task the player resumes every frame,
  // holding the score as a blocking loop does in Director. One that pauses
  // while another waits can't wait, and runs to its end:
  startTask(steps, name) {
    if (this.task) {
      for (let i = 0; !steps.next().done; i++) {
        if (i === maxSteps) {
          throw new Error(`Unable to pause '${name}' here.`)
        }
      }
    } else {
      this.task = steps
      this.resumeTask()
    }
  }

  resumeTask() {
    try {
      if (this.task.next().done) {
        this.task = null
      }
    } catch (error) {
      this.task = null
      console.error(`Task: ${error.message}`, error)
    }
  }

  // Every behaviour of the sprite that has the handler gets the event:
  sendToSprite(sprite, name, ...args) {
    let isHandled = false
    for (const behavior of [...sprite.scriptInstanceList]) {
      isHandled = this.callHandler(behavior, name, ...args) || isHandled
    }
    return isHandled
  }

  // Frame events go to all sprites, then to the frame script, and to the
  // movie scripts when the frame script has no handler:
  sendFrameEvent(name) {
    for (const sprite of Object.values(this.sprites)) {
      this.sendToSprite(sprite, name)
    }
    if (!this.callHandler(this.frameScript, name)) {
      this.callHandler(this.lingo.movie, name)
    }
  }

  // Input, in stage pixels. The mouse goes to the topmost sprite under it,
  // its release to the sprite it went down on. While a handler waits, input
  // only changes what Lingo reads, as no events go out in Director:
  mouseDown(loc, modifiers = {}) {
    const time = Date.now()
    const [clickH, clickV] = this.clickLoc
    // A double click ends the count, so a third click is a single one:
    this.isDoubleClick = (
      !this.isDoubleClick &&
      time - this.clickTime < doubleClickTime &&
      Math.abs(loc.locH - clickH) <= doubleClickDistance &&
      Math.abs(loc.locV - clickV) <= doubleClickDistance
    )
    this.modifiers = modifiers
    this.clickTime = time
    this.clickLoc = [loc.locH, loc.locV]
    this.isMouseDown = true
    this.mouseMove(loc)
    if (!this.task) {
      this.clickedSprite = this.hoveredSprite
      this.sendMouseEvent(this.clickedSprite, 'mouseDown')
    }
  }

  mouseUp(loc, modifiers = {}) {
    this.modifiers = modifiers
    this.isMouseDown = false
    this.mouseMove(loc)
    const sprite = this.clickedSprite
    this.clickedSprite = null
    if (this.task) {
      // The waiting handler takes the release.
    } else if (sprite && sprite !== this.hoveredSprite) {
      this.sendToSprite(sprite, 'mouseUpOutside')
    } else {
      this.sendMouseEvent(sprite, 'mouseUp')
    }
  }

  mouseMove(loc) {
    this.mouseLoc = [loc.locH, loc.locV]
    const sprite = this.getSpriteAt(loc, isActive)
    if (!this.task && sprite !== this.hoveredSprite) {
      if (this.hoveredSprite) {
        this.sendToSprite(this.hoveredSprite, 'mouseLeave')
      }
      this.hoveredSprite = sprite
      if (sprite) {
        this.sendToSprite(sprite, 'mouseEnter')
      }
    }
  }

  // Keys go to the focused field's sprite, the frame script and the movie
  // scripts, and into the field's text when none of them takes it:
  keyDown({ key, keyCode, ...modifiers }) {
    this.keys = { key, keyCode }
    this.modifiers = modifiers
    if (!this.task) {
      const sprite = this.getFocusedSprite()
      const isHandled = (
        sprite && this.sendToSprite(sprite, 'keyDown') ||
        this.callHandler(this.frameScript, 'keyDown') ||
        this.callHandler(this.lingo.movie, 'keyDown')
      )
      if (sprite && !isHandled) {
        const { member } = sprite
        if (key === '\b') {
          member.text = member.text.slice(0, -1)
        } else if (key >= ' ' || key === '\r') {
          member.text += key
        }
      }
    }
  }

  // The editable sprite that takes typing: the one Lingo chose, or the first:
  getFocusedSprite() {
    const sprites = Object.values(this.sprites).filter(
      sprite => sprite.editable || sprite.getMemberData()?.editable
    )
    return (
      sprites.find(sprite => sprite.channel === this.focusedChannel) ??
      sprites[0] ??
      null
    )
  }

  // The `cursor()` command's cursor, or else the one of the sprite under the
  // mouse: a CSS cursor for a number, the image and mask bitmaps for a list:
  get cursor() {
    const value = [-1, 0].includes(this.cursorValue)
      ? this.hoveredSprite?.cursor ?? 0
      : this.cursorValue
    return Array.isArray(value)
      ? { image: value[0].member, mask: value[1]?.member }
      : cursors[value] ?? 'default'
  }

  // The topmost sprite at `loc` of those the filter lets through:
  getSpriteAt(loc, filter = () => true) {
    return (
      Object.values(this.sprites)
        .filter(sprite => filter(sprite) && sprite.hitTest(loc))
        .sort((a, b) => b.locZ - a.locZ || b.channel - a.channel)[0] ?? null
    )
  }

  // Mouse events the sprite doesn't handle go to the frame script, then to
  // the movie scripts:
  sendMouseEvent(sprite, name) {
    if (
      !(sprite && this.sendToSprite(sprite, name)) &&
      !this.callHandler(this.frameScript, name)
    ) {
      this.callHandler(this.lingo.movie, name)
    }
  }

  getMember(nameOrNumber, castLib) {
    const member =
      typeof nameOrNumber === 'string'
        ? this.membersByName.get(nameOrNumber.toLowerCase())
        : this.movie.getMember(
            nameOrNumber % 65536,
            castLib ?? (Math.floor(nameOrNumber / 65536) + 1)
          )
    return member ? Member.get(this.movie, member) : undefined
  }

  // The channel of the topmost sprite under the mouse, or whether the mouse is
  // over the given one, covered or not:
  getRollover(spriteOrChannel) {
    const loc = point(...this.mouseLoc)
    return spriteOrChannel === undefined
      ? this.getSpriteAt(loc)?.channel ?? 0
      : this.getSprite(spriteOrChannel).hitTest(loc)
  }

  // `new(script "x", …)` makes an object, `new(#type, castLib)` a member:
  createObject(target, ...args) {
    return target instanceof LingoSymbol
      ? this.createMember(target.name, ...args)
      : Object.values(xtras).includes(target)
        ? new target(this, ...args)
        : newObject(target, ...args)
  }

  createMember(type, castLib = this.castLibs[0]) {
    if (type === 'vectorShape') {
      const member = this.movie.addMember({
        castLib: castLib.number,
        slot: null,
        type: 'xtra',
        name: '',
        ...createVectorShape()
      })
      return Member.get(this.movie, member)
    } else {
      throw new Error(`Unsupported member type: '${type}'.`)
    }
  }

  getCastLib(nameOrNumber) {
    const castLib =
      typeof nameOrNumber === 'string'
        ? this.castLibs.find(
            castLib => castLib.name.toLowerCase() === nameOrNumber.toLowerCase()
          )
        : this.castLibs[nameOrNumber - 1]
    if (castLib) {
      return castLib
    } else {
      throw new Error(`Unknown cast library: '${nameOrNumber}'.`)
    }
  }

  goTo(target) {
    if (typeof target === 'string') {
      const label = this.movie.score.labels.find(
        label => label.name.toLowerCase() === target.toLowerCase()
      )
      if (label) {
        this.nextFrame = label.frame
      } else {
        throw new Error(`Unknown frame label: '${target}'.`)
      }
    } else if (target >= 1 && target <= this.movie.score.frames.length) {
      this.nextFrame = target
    } else {
      throw new Error(`Invalid frame number: ${target}.`)
    }
  }

  // What compiled scripts take from the runtime, next to the value library:
  createEnvironment() {
    const player = this
    const { stageWidth, stageHeight } = this.movie.config
    const properties = {
      get actorList() {
        return player.actorList
      },
      set actorList(actorList) {
        player.actorList = actorList
      },
      get frame() {
        return player.frame
      },
      // The label of the current frame or the nearest one before it:
      get frameLabel() {
        return (
          player.movie.score.labels.findLast(
            label => label.frame <= player.frame
          )?.name ?? 0
        )
      },
      alertHook: 0,
      stage: {
        drawRect: rect(0, 0, stageWidth, stageHeight),
        rect: rect(0, 0, stageWidth, stageHeight)
      },
      get floatPrecision() {
        return settings.floatPrecision
      },
      set floatPrecision(precision) {
        settings.floatPrecision = precision
      },
      get itemDelimiter() {
        return settings.itemDelimiter
      },
      set itemDelimiter(delimiter) {
        settings.itemDelimiter = delimiter
      },
      runMode: 'Projector',
      maxInteger: 2 ** 31 - 1,
      // `the number of member aName`, -1 for missing members:
      number: member => member?.number ?? -1,
      get moviePath() {
        return player.moviePath
      },
      platform: 'Macintosh,PowerPC',
      get clickLoc() {
        return point(...player.clickLoc)
      },
      get mouseLoc() {
        return point(...player.mouseLoc)
      },
      get mouseH() {
        return player.mouseLoc[0]
      },
      get mouseV() {
        return player.mouseLoc[1]
      },
      get shiftDown() {
        return !!player.modifiers.shiftDown
      },
      get commandDown() {
        return !!player.modifiers.commandDown
      },
      get controlDown() {
        return !!player.modifiers.controlDown
      },
      get optionDown() {
        return !!player.modifiers.optionDown
      },
      get mouseDown() {
        return player.isMouseDown
      },
      get doubleClick() {
        return player.isDoubleClick
      },
      get key() {
        return player.keys.key
      },
      get keyCode() {
        return player.keys.keyCode
      },
      get keyboardFocusSprite() {
        return player.getFocusedSprite()?.channel ?? -1
      },
      set keyboardFocusSprite(channel) {
        player.focusedChannel = Number(channel)
      },
      get milliseconds() {
        return Date.now() - player.startTime
      },
      get ticks() {
        return Math.floor((Date.now() - player.startTime) * 60 / 1000)
      }
    }
    // Fail loudly on what the runtime doesn't provide yet:
    const the = new Proxy(properties, {
      get(target, key) {
        if (key in target) {
          return target[key]
        } else {
          throw new Error(`Unsupported the property: '${String(key)}'.`)
        }
      },
      set(target, key, propertyValue) {
        if (key in target) {
          target[key] = propertyValue
          return true
        } else {
          throw new Error(`Unsupported the property: '${String(key)}'.`)
        }
      }
    })
    return {
      the,
      sprite: channel => this.getSprite(channel),
      member: (nameOrNumber, castLib) => this.getMember(nameOrNumber, castLib),
      castLib: nameOrNumber => this.getCastLib(nameOrNumber),
      newObject: (target, ...args) => this.createObject(target, ...args),
      erase: member => member.erase(),
      rollOver: channel => this.getRollover(channel),
      go: target => this.goTo(target),
      cursor: value => {
        this.cursorValue = value
      },
      updateStage: () => this.render(),
      alert: text => this.alert(string(text)),
      nothing: () => {},
      pass,
      charPosToLoc: (member, position) =>
        point(
          ...getCharLoc(member.member, position, name =>
            this.movie.getFont(name)
          )
        ),
      put: (...values) => console.log(values.map(string).join(' ')),
      sendSprite: (sprite, event, ...args) =>
        this.sendToSprite(
          sprite instanceof Sprite ? sprite : this.getSprite(sprite),
          string(event),
          ...args
        ),
      sendAllSprites: (event, ...args) => {
        for (const sprite of Object.values(this.sprites)) {
          this.sendToSprite(sprite, string(event), ...args)
        }
      },
      xtra: name => {
        const xtra = xtras[string(name).toLowerCase()]
        if (xtra) {
          return xtra
        } else {
          throw new Error(`Unsupported xtra: '${name}'.`)
        }
      }
    }
  }
}
