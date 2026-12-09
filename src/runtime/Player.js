import { MovieCompiler } from '../lingo/compile.js'
import {
  createInstance,
  linkScript,
  linkScripts,
  newObject
} from '../lingo/linkScripts.js'
import { createVectorShape } from '../vectorShapes.js'
import { encodeGif } from '../gif.js'
import {
  createBitmap,
  createField,
  createFilmLoop,
  createFlash,
  createText
} from '../members.js'
import { createFrame } from '../Score.js'
import {
  LingoDate,
  LingoImage,
  LingoList,
  LingoSymbol,
  Media,
  PropList,
  isTrue,
  point,
  propList,
  rect,
  settings,
  string,
  symbol,
  value
} from '../lingo/values.js'
import * as values from '../lingo/values.js'
import { CastLib } from './CastLib.js'
import { FileIO, createStorage } from './FileIO.js'
import { Multiuser } from './Multiuser.js'
import { Member, emptyMember } from './Member.js'
import {
  editText,
  getFieldSelection,
  getRange,
  getWordRange
} from '../editing.js'
import { Sprite, callHandlers, getHandler, ownHandlers } from './Sprite.js'

// The Xtras Lingo can make instances of, with `new(xtra "name")`:
const xtras = { fileio: FileIO, multiuser: Multiuser }

// The members `new(#type)` makes, by their types' names in lowercase:
const memberCreators = {
  vectorshape: () => ({ type: 'xtra', ...createVectorShape() }),
  flash: () => ({ type: 'xtra', ...createFlash() }),
  field: () => ({ type: 'field', ...createField() }),
  text: () => ({ type: 'xtra', ...createText() }),
  bitmap: () => ({ type: 'bitmap', ...createBitmap() }),
  filmloop: () => ({ type: 'filmLoop', ...createFilmLoop() })
}

// What handlers return when they `pass` the event on:
const pass = Symbol('pass')
// What `abort` throws to end the handlers that run, not an error:
const aborted = Symbol('abort')

// A sprite takes the mouse when a behaviour of it handles one of these:
const mouseEvents = [
  'mouseDown', 'mouseUp', 'mouseUpOutside', 'mouseEnter', 'mouseLeave',
  'mouseWithin', 'rightMouseDown', 'rightMouseUp'
]

// Sprites without mouse handlers let clicks through, as Director's inactive
// sprites do, but editable fields take them:
function isActive(sprite) {
  return (
    isEditable(sprite) ||
    sprite.scriptInstanceList.some(behavior =>
      mouseEvents.some(name => getHandler(behavior, name))
    )
  )
}

function isEditable(sprite) {
  return sprite.editable || !!sprite.getMemberData()?.editable
}

// A second click within the Mac's double-click time and a few pixels of the
// first is a double click:
const doubleClickTime = 500

// What `member()` gives for names and numbers no member has:
const missingMember = { castLib: 1, slot: -1, type: 'empty', name: '' }
// Steps a pausing handler may take where it can't pause, before we stop it
// rather than freeze the page:
const maxSteps = 100000
// `go previous`, `go loop` and `go next`, as markers from the current one:
const markerOffsets = { previous: -1, loop: 0, next: 1 }
const doubleClickDistance = 4

// `the date` as 12/8/26, `the abbr date` as Tue, Dec 8, 2026 and `the long
// date` as Tuesday, December 8, 2026:
const shortDateFormat = { month: 'numeric', day: 'numeric', year: '2-digit' }
const abbrDateFormat = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric'
}
const longDateFormat = {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric'
}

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
    const compiler = new MovieCompiler(
      movie.members.filter(member => member.type === 'script')
    )
    const { lingo, scripts, missing } = await linkScripts(
      compiler.scripts.map(script => compiler.compile(script)),
      player.createEnvironment()
    )
    player.compiler = compiler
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
      movieName = '',
      saveFile = () => {},
      openFile = () => Promise.resolve(null),
      hosts = {},
      openSocket = url => new WebSocket(url),
      openPage = () => {},
      playSound = () => {},
      setSoundVolume = () => {},
      captureStage = () => {
        throw new Error('Unable to draw the stage without a stage.')
      },
      externalParams = {}
    } = {}
  ) {
    this.movie = movie
    this.render = render
    this.alert = alert
    this.storage = storage
    this.moviePath = moviePath
    this.movieName = movieName
    this.saveFile = saveFile
    this.openFile = openFile
    // The servers of hosts the movie names, by host name:
    this.hosts = hosts
    this.openSocket = openSocket
    this.openPage = openPage
    this.playSound = playSound
    this.setSoundVolume = setSoundVolume
    this.captureStage = captureStage
    // The parameters of the embedding page, by their lowercase names:
    this.externalParams = externalParams
    // The sounds Lingo gives the channels start with the next frame, as
    // Director mixes them, so the last one a frame gives each channel plays:
    this.soundsByChannel = new Map()
    this.soundChannels = new Map()
    // The files the user saves and opens, while the movie plays:
    this.userFiles = createStorage()
    this.sprites = []
    // The score plays a copy of the movie's, which Lingo can replace:
    this.score = movie.score.clone()
    this.frameSpanId = null
    this.frame = 0
    this.hasGone = false
    this.toldSprite = null
    // The channel of the sprite whose behaviour describes its properties:
    this.currentSpriteNum = 0
    this.frameScript = null
    this.actorList = new LingoList()
    this.cursorValue = 0
    this.castLibs = movie.container.casts.map(cast => new CastLib(movie, cast))
    this.isMouseDown = false
    this.clickedSprite = null
    // The channel of the active sprite clicked last, or 0 for the stage:
    this.clickOn = 0
    this.hoveredSprite = null
    this.mouseLoc = [0, 0]
    this.clickLoc = [0, 0]
    this.clickTime = -Infinity
    this.isDoubleClick = false
    this.keys = { key: '', keyCode: 0 }
    this.keyDownScript = ''
    this.keyUpScript = ''
    // The fetches of net Lingo, their ids counting from 1:
    this.netTasks = []
    // The frames that `play` came from, which `play done` returns to:
    this.playedFrames = []
    this.focusedChannel = null
    this.modifiers = {}
    this.startTime = Date.now()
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
        // The first frame's sprites keep what prepareMovie sets on them:
        for (const record of this.score.frames[0].sprites) {
          this.getSprite(record.channel).reset(record)
        }
        this.callHandler(this.lingo.movie, 'prepareMovie')
        this.enterSpans()
      } else {
        // A `go` has entered its frame already, and skips the exitFrame of
        // the one it left, as in Director:
        if (!this.hasGone) {
          this.sendFrameEvent('exitFrame')
        }
        // Empty scores don't play:
        if (!this.hasGone && this.score.frames.length > 0) {
          this.frame = Math.min(this.frame + 1, this.score.frames.length)
          this.enterSpans()
        }
      }
      this.hasGone = false
      for (const actor of [...this.actorList]) {
        this.callHandler(actor, 'stepFrame')
      }
      this.sendFrameEvent('prepareFrame')
      if (isFirst) {
        this.callHandler(this.lingo.movie, 'startMovie')
      }
      this.sendFrameEvent('enterFrame')
      if (this.hoveredSprite) {
        this.sendToSprite(this.hoveredSprite, 'mouseWithin')
      }
    }
    // Flash sprites play at their own frame rates, and Lingo handles what
    // their getURL() calls ask for once they have played:
    const time = Date.now()
    for (const sprite of this.getFlashSprites()) {
      const flash = sprite.getFlash()
      flash.update(time)
      for (const { url } of flash.urlRequests.splice(0)) {
        if (url.startsWith('lingo:')) {
          this.doLingo(url.slice(6))
        } else {
          throw new Error(`Unsupported Flash URL: '${url}'.`)
        }
      }
    }
    for (const [channel, { sound, loopCount, volume }] of this
      .soundsByChannel) {
      this.playSound(channel, sound, { loopCount, volume })
    }
    this.soundsByChannel.clear()
    this.render()
  }

  start() {
    const interval = 1000 / this.movie.config.frameRate
    let last = 0
    const step = time => {
      if (time - last >= interval) {
        last = time
        this.tick()
      }
    }
    // Ask for the next frame first, so an error in this one doesn't end the
    // movie:
    const animate = time => {
      this.animationFrame = requestAnimationFrame(animate)
      step(time)
    }
    this.animationFrame = requestAnimationFrame(animate)
    // Hidden pages get no animation frames, and their timers slow down to a
    // minute, so a worker's timer runs the movie there, as projectors and
    // Shockwave kept playing in the background, answering servers:
    this.clock = new Worker(
      URL.createObjectURL(
        new Blob([`setInterval(() => postMessage(0), ${interval})`])
      )
    )
    this.clock.onmessage = () => {
      if (document.hidden) {
        step(performance.now())
      }
    }
  }

  // Stop the movie as Director does when it quits: the sprites end, then the
  // movie:
  stop() {
    if (this.animationFrame !== undefined) {
      cancelAnimationFrame(this.animationFrame)
      this.clock.terminate()
    }
    for (const sprite of Object.values(this.sprites)) {
      this.sendToSprite(sprite, 'endSprite')
    }
    if (this.frameScript) {
      this.callHandler(this.frameScript, 'endSprite')
    }
    this.callHandler(this.lingo.movie, 'stopMovie')
  }

  // Director ends all the old score's sprites with the frame reading 0, and
  // begins the new score's in the same frame, even where they match:
  replaceScore(score) {
    const { frame } = this
    this.frame = 0
    this.enterSpans()
    this.score = score
    this.frame = frame
    this.enterSpans()
  }

  // End the sprites whose span is over and begin the new ones, in channel
  // order, the frame script last. The others take the frame's record, but
  // keep what Lingo set in their span. Puppets keep what Lingo gave them:
  enterSpans() {
    // Empty scores have no frames, and no sprites:
    const { script, sprites } = (
      this.score.frames[this.frame - 1] ??
      createFrame()
    )
    const recordsByChannel = new Map(
      sprites.map(record => [record.channel, record])
    )
    // The channels are the movie's, whichever score plays in them:
    const { channelCount } = this.movie.score
    const begun = []
    for (let channel = 1; channel <= channelCount; channel++) {
      const record = recordsByChannel.get(channel)
      const spanId = record?.span ?? null
      const sprite = this.getSprite(channel)
      if (spanId !== sprite.spanId) {
        sprite.spanId = spanId
        if (!sprite.puppet) {
          this.sendToSprite(sprite, 'endSprite')
          if (sprite.state.span !== record?.span) {
            sprite.reset(record ?? null)
          }
          sprite.scriptInstanceList = LingoList.from(
            record?.span
              ? this.score.spans
                  .find(span => span.id === spanId)
                  .behaviors.filter(({ member }) => this.isScript(member))
                  .map(behavior => this.createBehavior(behavior, channel))
              : []
          )
          if (record) {
            begun.push(sprite)
          }
        }
      } else if (record && !sprite.puppet) {
        sprite.update(record)
      }
    }
    const frameSpanId = script?.span ?? null
    if (frameSpanId !== this.frameSpanId) {
      this.frameSpanId = frameSpanId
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

  // The score keeps behaviours whose script was deleted, and their slot may
  // hold another member since:
  isScript({ slot, castLib }) {
    return this.movie.getMember(slot, castLib)?.type === 'script'
  }

  // Sound channels keep their volume from sound to sound. They play a member,
  // or a property list of one, its loop count and volume:
  getSoundChannel(number) {
    const player = this
    let volume = 255
    if (!this.soundChannels.has(number)) {
      this.soundChannels.set(number, {
        play(memberOrProps) {
          const props =
            memberOrProps instanceof PropList
              ? memberOrProps
              : propList([symbol('member'), memberOrProps])
          volume = props.getaProp(symbol('volume')) ?? volume
          player.soundsByChannel.set(number, {
            sound: props.getaProp(symbol('member')).member,
            loopCount: props.getaProp(symbol('loopCount')) ?? 1,
            volume
          })
        },

        get volume() {
          return volume
        },

        set volume(newVolume) {
          this.fadeTo(newVolume, 0)
        },

        fadeTo(newVolume, duration) {
          volume = newVolume
          player.setSoundVolume(number, volume, duration)
        }
      })
    }
    return this.soundChannels.get(number)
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
    // Director asks for the descriptions while a sprite is being authored:
    this.currentSpriteNum = channel
    const descriptions = behavior.getPropertyDescriptionList?.()
    this.currentSpriteNum = 0
    for (const [key, description] of descriptions?.entries ?? []) {
      setProperty(key, description.getaProp(symbol('default')))
    }
    if (parameters) {
      for (const [key, parameter] of value(parameters).entries) {
        setProperty(key, parameter)
      }
    }
    behavior.spriteNum = channel
    // Lingo's calls to a behaviour's handlers also run on the behaviours
    // attached before it that have them, as Vectorama's windows show
    // themselves through their window behaviour. The player calls a
    // behaviour's own handlers:
    const getSprite = () => this.getSprite(channel)
    return channel > 0
      ? new Proxy(behavior, {
          get(target, key, receiver) {
            if (key === ownHandlers) {
              return target
            } else {
              const behaviors = [...getSprite().scriptInstanceList]
              const callers = behaviors.slice(
                0,
                behaviors.indexOf(receiver) + 1
              )
              return (
                typeof key === 'string' &&
                callers.some(caller => getHandler(caller, key))
              )
                ? (...args) => callHandlers(callers, key, args)
                : Reflect.get(target, key, receiver)
            }
          }
        })
      : behavior
  }

  // Sprites are found by their number, or by themselves:
  getSprite(spriteOrChannel) {
    const channel = Number(spriteOrChannel)
    // Sprite 0 has nothing in it, but Lingo can ask for it:
    if (channel < 0 || channel > this.movie.score.channelCount) {
      throw new Error(`Invalid sprite number: ${channel}.`)
    }
    return (this.sprites[channel] ??= new Sprite(this.movie, channel))
  }

  // Run Lingo as `do` does: as a handler of its own, in the movie's
  // environment, with the globals it declares:
  // Lingo that fails to compile is reported as handlers' errors are:
  async doLingo(source) {
    try {
      const script = await linkScript(
        this.compiler.compile({
          name: 'do',
          scriptType: 'movie',
          source: `on runLingo\n${source}\nend`
        }),
        this.lingo
      )
      this.callHandler(script, 'runLingo')
    } catch (error) {
      console.error(`do: ${error.message}`, error)
    }
  }

  // Call a handler if the target has it; an error is logged and the movie
  // plays on:
  callHandler(target, name, ...args) {
    const handler = target && getHandler(target, name)
    if (handler) {
      try {
        const result = handler.apply(target, args)
        if (result === pass) {
          return false
        } else if (typeof result?.next === 'function') {
          this.startTask(result, name)
        }
      } catch (error) {
        if (error === aborted) {
          return true
        }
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
      if (error !== aborted) {
        console.error(`Task: ${error.message}`, error)
      }
    }
  }

  // Every behaviour of the sprite that has the handler gets the event, but
  // not through the handlers they take from each other:
  sendToSprite(sprite, name, ...args) {
    let isHandled = false
    for (const behavior of [...sprite.scriptInstanceList]) {
      if (name in behavior) {
        isHandled = this.callHandler(behavior, name, ...args) || isHandled
      }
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
      this.clickOn = this.hoveredSprite?.channel ?? 0
      // Clicks in editable fields focus them and put the caret where they
      // are:
      const sprite = this.clickedSprite
      if (sprite && isEditable(sprite)) {
        const position = sprite.getTextPosition(loc)
        this.focusedChannel = sprite.channel
        sprite.member.selection = this.isDoubleClick
          ? getWordRange(sprite.member.text, position)
          : [position, position]
      }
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
      // Checkboxes toggle and radio buttons check before scripts hear it:
      const member = sprite?.getMemberData()
      if (member?.buttonType === 'checkBox') {
        member.hilite = !member.hilite
      } else if (member?.buttonType === 'radioButton') {
        member.hilite = true
      }
      this.sendMouseEvent(sprite, 'mouseUp')
    }
  }

  mouseMove(loc) {
    this.mouseLoc = [loc.locH, loc.locV]
    // Dragging from a click in a field selects its text:
    const { clickedSprite } = this
    if (this.isMouseDown && clickedSprite && isEditable(clickedSprite)) {
      const { member } = clickedSprite
      member.selection = [
        member.selection[0],
        clickedSprite.getTextPosition(loc)
      ]
    }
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
    // Flash sprites follow the mouse while they're on top, or while they hold
    // it with a pressed button or a drag:
    const topSprite = this.getSpriteAt(loc)
    for (const sprite of this.getFlashSprites()) {
      const flash = sprite.getFlash()
      const isTarget = (
        sprite === topSprite ||
        flash.pressedButton ||
        flash.drag
      )
      flash.updateMouse(
        isTarget && sprite.buttonsEnabled ? sprite.getFlashPoint(loc) : null,
        this.isMouseDown
      )
    }
  }

  getFlashSprites() {
    return Object.values(this.sprites).filter(
      sprite => sprite.getMemberData()?.xtraName === 'flash'
    )
  }

  // Keys go to the focused field's sprite, the frame script and the movie
  // scripts, and into the field's text when none of them takes it:
  // The key scripts run first, as Director's primary event handlers do, and
  // pass the event on:
  async keyDown({ key, keyCode, ...modifiers }) {
    this.keys = { key, keyCode }
    this.modifiers = modifiers
    if (this.keyDownScript) {
      await this.doLingo(this.keyDownScript)
    }
    if (!this.task) {
      // Flash buttons take the keys of characters, wherever the focus is:
      const isPressed = (
        key.length === 1 &&
        !modifiers.commandDown &&
        this.getFlashSprites()
          .filter(sprite => sprite.buttonsEnabled)
          .map(sprite => sprite.getFlash().pressKey(key.charCodeAt(0)))
          .includes(true)
      )
      // A focused field of a Flash sprite takes typing the buttons leave, as
      // Flash has the keys, or else Director's fields and handlers do:
      const flash = this.getFocusedFlash()
      if (flash) {
        if (!isPressed) {
          flash.typeKey(key, modifiers)
        }
      } else {
        const sprite = this.getFocusedSprite()
        const isHandled = (
          sprite && this.sendToSprite(sprite, 'keyDown') ||
          this.callHandler(this.frameScript, 'keyDown') ||
          this.callHandler(this.lingo.movie, 'keyDown')
        )
        if (sprite && !isHandled) {
          const { member } = sprite
          if (key === '\t') {
            // Fields that auto tab pass the focus on to the next editable
            // sprite, or round to the first. Shift doesn't go back:
            if (member.autoTab) {
              const sprites = Object.values(this.sprites).filter(isEditable)
              const next = sprites.find(
                ({ channel }) => channel > sprite.channel
              )
              this.focusSprite(next ?? sprites[0])
            }
          } else {
            const { text, selection } = editText(
              member.text,
              getFieldSelection(member),
              key,
              modifiers,
              member.layoutText().lines
            )
            member.text = text
            member.selection = selection
          }
        }
      }
    }
  }

  async keyUp({ key, keyCode, ...modifiers }) {
    this.keys = { key, keyCode }
    this.modifiers = modifiers
    if (this.keyUpScript) {
      await this.doLingo(this.keyUpScript)
    }
    if (!this.task) {
      const sprite = this.getFocusedSprite()
      if (!(sprite && this.sendToSprite(sprite, 'keyUp'))) {
        if (!this.callHandler(this.frameScript, 'keyUp')) {
          this.callHandler(this.lingo.movie, 'keyUp')
        }
      }
    }
  }

  // The clipboard copies from the field that takes typing and pastes into
  // it, as text with the Mac's returns:
  getSelectedText() {
    const flash = this.getFocusedFlash()
    const member = this.getFocusedSprite()?.member
    if (flash) {
      return flash.getSelectedText()
    } else if (member?.selection) {
      return member.text.slice(...getRange(member.selection))
    } else {
      return ''
    }
  }

  pasteText(string) {
    const text = convertLineBreaks(string)
    const flash = this.getFocusedFlash()
    const member = this.getFocusedSprite()?.member
    if (flash) {
      flash.pasteText(text)
    } else if (member) {
      const [start, end] = getRange(getFieldSelection(member))
      member.text = member.text.slice(0, start) + text + member.text.slice(end)
      member.selection = [start + text.length, start + text.length]
    }
  }

  getFocusedFlash() {
    return this.getFlashSprites()
      .map(sprite => sprite.getFlash())
      .find(flash => flash.focusedField)
  }

  // Focusing fields that auto tab selects all their text, others keep their
  // selection:
  focusSprite(sprite) {
    const { member } = sprite
    this.focusedChannel = sprite.channel
    if (member.autoTab) {
      member.selection = [0, member.text.length]
    }
  }

  // The editable sprite that takes typing: the one Lingo chose, or the first:
  getFocusedSprite() {
    const sprites = Object.values(this.sprites).filter(isEditable)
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

  // Members are found by name without case, the first of a name wins, in all
  // cast libraries or the given one. Missing ones are Director's member -1:
  getMember(nameOrNumber, castLib) {
    const castLibNumber =
      castLib instanceof CastLib
        ? castLib.number
        : typeof castLib === 'number'
          ? castLib
          : castLib !== undefined
            ? this.getCastLib(castLib).number
            : undefined
    let member
    if (typeof nameOrNumber === 'string') {
      member = this.movie.findMember(nameOrNumber, castLibNumber)
    } else if (nameOrNumber === 0) {
      member = emptyMember
    } else {
      member = this.movie.getMember(
        nameOrNumber % 65536,
        castLibNumber ?? Math.floor(nameOrNumber / 65536) + 1
      )
    }
    return Member.get(this.movie, member ?? missingMember)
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
    // Symbols are names in any case:
    const createData = memberCreators[type.toLowerCase()]
    if (createData) {
      const member = this.movie.addMember({
        castLib: castLib.number,
        slot: null,
        name: '',
        ...createData()
      })
      return Member.get(this.movie, member)
    } else {
      throw new Error(`Unsupported member type: '${type}'.`)
    }
  }

  // Fetch a URL and tell the id of the fetch, which netDone(), netError() and
  // netTextResult() ask about. Errors are Director's codes:
  fetchNet(url, options, handleResponse) {
    const controller = new AbortController()
    const task = { url, controller, isDone: false, error: '', text: '' }
    this.netTasks.push(task)
    const load = async () => {
      try {
        const response = await fetch(this.getNetURL(url), {
          ...options,
          signal: controller.signal
        })
        if (response.ok) {
          await handleResponse(response, task)
          task.error = 'OK'
        } else {
          // Requested object could not be found:
          task.error = 4165
        }
      } catch {
        // Aborted fetches keep the error netAbort() gave them, others could
        // not connect to the remote host:
        if (!controller.signal.aborted) {
          task.error = 4146
        }
      }
      task.isDone = true
    }
    load()
    return this.netTasks.length
  }

  // Fetch a file into the movie's files:
  preloadNetThing(url) {
    return this.fetchNet(url, {}, async response => {
      this.movie.files.set(url, new Uint8Array(await response.arrayBuffer()))
    })
  }

  // getNetText() sends its properties in the URL, postNetText() as a form.
  // Both end the lines of the text they get with returns:
  getNetText(url, props) {
    const query = getFormData(props)
    const separator = url.includes('?') ? '&' : '?'
    return this.fetchNet(
      query ? url + separator + query : url,
      {},
      async (response, task) => {
        task.text = convertLineBreaks(await response.text())
      }
    )
  }

  postNetText(url, props) {
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: getFormData(props)
    }
    return this.fetchNet(url, options, async (response, task) => {
      task.text = convertLineBreaks(await response.text())
    })
  }

  // Fetches end when aborted, by id as if they were done, by URL with the
  // error Director gives them:
  abortNet(idOrUrl) {
    const isUrl = typeof idOrUrl === 'string'
    const tasks = isUrl
      ? this.netTasks.filter(task => task.url === idOrUrl)
      : [this.getNetTask(idOrUrl)]
    for (const task of tasks) {
      if (!task.isDone) {
        task.isDone = true
        task.error = isUrl ? 4242 : 'OK'
        task.controller.abort()
      }
    }
  }

  // The names of the files and folders in a folder of the movie's files, in
  // the Mac's order:
  getFileNames(folder) {
    const prefix = folder.endsWith('/') ? folder : `${folder}/`
    const names = new Set()
    for (let index = 0; index < this.storage.length; index++) {
      const path = this.storage.key(index)
      if (path.startsWith(prefix)) {
        names.add(path.slice(prefix.length).split('/')[0])
      }
    }
    return [...names].sort((a, b) =>
      a.localeCompare(b, 'en', { sensitivity: 'base' })
    )
  }

  // Without an id, the last fetch:
  getNetTask(id = this.netTasks.length) {
    return this.netTasks[id - 1]
  }

  // URLs on hosts with a server of their own go there instead, relative ones
  // stay as they are:
  getNetURL(url) {
    if (URL.canParse(url)) {
      const { hostname, pathname, search } = new URL(url)
      const server = this.hosts[hostname.toLowerCase()]
      return server ? new URL(pathname + search, server).href : url
    } else {
      return url
    }
  }

  // The WebSocket of a Multiuser server, at the server of its host when it is
  // mapped:
  getSocketURL(host, port) {
    const server = this.hosts[host.toLowerCase()]
    return server
      ? `${server.replace(/^http/, 'ws').replace(/\/?$/, '/')}`
      : `ws://${host}:${port}/`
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
      this.enterFrame(this.getLabelFrame(target))
    } else if (target >= 1 && target <= this.score.frames.length) {
      this.enterFrame(target)
    } else {
      throw new Error(`Invalid frame number: ${target}.`)
    }
  }

  getLabelFrame(name) {
    const label = this.score.labels.find(
      label => label.name.toLowerCase() === name.toLowerCase()
    )
    if (label) {
      return label.frame
    } else {
      throw new Error(`Unknown frame label: '${name}'.`)
    }
  }

  // The frame of the marker `offset` markers from the current one, the last
  // at or before the playhead, held at the first and the last:
  getMarkerFrame(offset) {
    const { labels } = this.score
    const index = labels.findLastIndex(label => label.frame <= this.frame)
    const clamped = Math.min(Math.max(index + offset, 0), labels.length - 1)
    return labels[clamped]?.frame ?? 1
  }

  // The frame's sprites begin as soon as Lingo goes there, so the handler
  // that went can use them. Its other events follow with the next tick:
  enterFrame(frame) {
    this.frame = frame
    this.hasGone = true
    this.enterSpans()
  }

  // What compiled scripts take from the runtime, next to the value library:
  createEnvironment() {
    const player = this
    const { stageWidth, stageHeight } = this.movie.config
    const stage = {
      // The title of the stage's window, empty until Lingo gives it one:
      title: '',
      drawRect: rect(0, 0, stageWidth, stageHeight),
      rect: rect(0, 0, stageWidth, stageHeight),
      // The stage draws into a new image each time Lingo reads it:
      get image() {
        const { width, height, rgba } = player.captureStage()
        return new LingoImage(width, height, 32, rgba)
      }
    }
    // `the selStart` and `the selEnd` are the focused field's selection,
    // set one end at a time:
    const getFocusedSelection = () => {
      const member = player.getFocusedSprite()?.member
      return member ? getFieldSelection(member) : [0, 0]
    }
    const setFocusedSelection = (index, position) => {
      const member = player.getFocusedSprite()?.member
      if (member) {
        member.selection = getFocusedSelection().with(index, Number(position))
      }
    }
    const properties = {
      get 'actorList'() {
        return player.actorList
      },
      set 'actorList'(actorList) {
        player.actorList = actorList
      },
      get 'frame'() {
        return player.frame
      },
      get 'lastFrame'() {
        return player.score.frames.length
      },
      // Lingo reads and replaces copies of the score, which take the stage's
      // size when they become film loops:
      get 'score'() {
        const { width, height } = stage.rect
        return new Media(player.score.clone(), [0, 0, width, height])
      },
      set 'score'({ score }) {
        player.replaceScore(score.clone())
      },
      get 'currentSpriteNum'() {
        return player.currentSpriteNum
      },
      // The names of the markers, each on its own line:
      get 'labelList'() {
        return player.score.labels
          .map(label => `${label.name}\r`)
          .join('')
      },
      // The label of the current frame or the nearest one before it:
      get 'frameLabel'() {
        return (
          player.score.labels.findLast(
            label => label.frame <= player.frame
          )?.name ?? 0
        )
      },
      'alertHook': 0,
      'emulateMultiButtonMouse': false,
      stage,
      // Without movies in windows, the stage is always the active window:
      'activeWindow': stage,
      get 'floatPrecision'() {
        return settings.floatPrecision
      },
      set 'floatPrecision'(precision) {
        settings.floatPrecision = precision
      },
      get 'itemDelimiter'() {
        return settings.itemDelimiter
      },
      set 'itemDelimiter'(delimiter) {
        settings.itemDelimiter = delimiter
      },
      'runMode': 'Projector',
      // Idle events go out as often as Director likes, which changes nothing
      // here:
      'idleHandlerPeriod': 0,
      // Lingo on Roman systems, which changes nothing here:
      'romanLingo': true,
      'maxInteger': 2 ** 31 - 1,
      // The screen shows millions of colours:
      'colorDepth': 32,
      // `the number of member aName`, -1 for missing members:
      'number': member => member.number,
      // The number of the cast library's last member, as Director counts:
      'numberOfMembers': castLib =>
        Math.max(
          0,
          ...player.movie.members
            .filter(member => member.castLib === castLib.number)
            .map(member => member.slot)
        ),
      get 'moviePath'() {
        return player.moviePath
      },
      get 'movieName'() {
        return player.movieName
      },
      // Restage doesn't play the score's tempo channel, so frames follow the
      // movie's own tempo:
      'frameTempo': this.movie.config.frameRate,
      'platform': 'Macintosh,PowerPC',
      // Movies tell Windows by its 256, Macs by others. Director 8.5's value
      // on a Mac isn't measured, so we give the Power Macs' Gestalt machine
      // type:
      'machineType': 406,
      get 'clickOn'() {
        return player.clickOn
      },
      get 'clickLoc'() {
        return point(...player.clickLoc)
      },
      get 'mouseLoc'() {
        return point(...player.mouseLoc)
      },
      get 'mouseH'() {
        return player.mouseLoc[0]
      },
      get 'mouseV'() {
        return player.mouseLoc[1]
      },
      // The member of the sprite under the mouse, or VOID:
      get 'mouseMember'() {
        return (
          player.getSpriteAt(point(...player.mouseLoc))?.member ??
          undefined
        )
      },
      get 'shiftDown'() {
        return !!player.modifiers.shiftDown
      },
      get 'commandDown'() {
        return !!player.modifiers.commandDown
      },
      get 'controlDown'() {
        return !!player.modifiers.controlDown
      },
      get 'optionDown'() {
        return !!player.modifiers.optionDown
      },
      get 'mouseDown'() {
        return player.isMouseDown
      },
      get 'doubleClick'() {
        return player.isDoubleClick
      },
      get 'key'() {
        return player.keys.key
      },
      get 'keyCode'() {
        return player.keys.keyCode
      },
      get 'keyDownScript'() {
        return player.keyDownScript
      },
      set 'keyDownScript'(script) {
        player.keyDownScript = string(script)
      },
      get 'keyUpScript'() {
        return player.keyUpScript
      },
      set 'keyUpScript'(script) {
        player.keyUpScript = string(script)
      },
      'soundLevel': 7,
      // The stage's window on the screen:
      'stageLeft': this.movie.config.stageRect[0],
      'stageTop': this.movie.config.stageRect[1],
      'stageRight': this.movie.config.stageRect[2],
      'stageBottom': this.movie.config.stageRect[3],
      // The time and the date as a Mac in the US formats them:
      get 'time'() {
        return formatTime(new Date(), false)
      },
      get 'short time'() {
        return formatTime(new Date(), false)
      },
      get 'abbr time'() {
        return formatTime(new Date(), false)
      },
      get 'long time'() {
        return formatTime(new Date(), true)
      },
      get 'date'() {
        return formatDate(new Date(), shortDateFormat)
      },
      get 'short date'() {
        return formatDate(new Date(), shortDateFormat)
      },
      get 'abbr date'() {
        return formatDate(new Date(), abbrDateFormat)
      },
      get 'long date'() {
        return formatDate(new Date(), longDateFormat)
      },
      get 'systemDate'() {
        const now = new Date()
        const today = new LingoDate(
          now.getFullYear(),
          now.getMonth() + 1,
          now.getDate()
        )
        today.seconds = (
          now.getHours() * 3600 +
          now.getMinutes() * 60 +
          now.getSeconds()
        )
        return today
      },
      // NOTE: random() doesn't follow the seed:
      'randomSeed': 0,
      get 'selStart'() {
        return getRange(getFocusedSelection())[0]
      },
      set 'selStart'(position) {
        setFocusedSelection(0, position)
      },
      get 'selEnd'() {
        return getRange(getFocusedSelection())[1]
      },
      set 'selEnd'(position) {
        setFocusedSelection(1, position)
      },
      get 'keyboardFocusSprite'() {
        return player.getFocusedSprite()?.channel ?? -1
      },
      set 'keyboardFocusSprite'(channel) {
        const sprite = player.sprites[channel]
        if (sprite) {
          player.focusSprite(sprite)
        } else {
          player.focusedChannel = Number(channel)
        }
      },
      get 'milliseconds'() {
        return Date.now() - player.startTime
      },
      get 'ticks'() {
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
    // Lingo calls the properties of `the` as functions too, as in
    // `stageRight()`, but `date()` makes dates:
    const functions = Object.fromEntries(
      Object.keys(properties)
        .filter(key => !(key in values))
        .map(key => [key, () => the[key]])
    )
    return {
      ...functions,
      the,
      // Within `tell`, sprites are those of the told film loop:
      sprite: channel =>
        this.toldSprite
          ? this.toldSprite
              .getFilmLoopSprites()
              .find(sprite => sprite.channel === Number(channel))
          : this.getSprite(channel),
      tell: (sprite, statements) => {
        const { toldSprite } = this
        this.toldSprite = sprite
        try {
          statements()
        } finally {
          this.toldSprite = toldSprite
        }
      },
      member: (nameOrNumber, castLib) => this.getMember(nameOrNumber, castLib),
      castLib: nameOrNumber => this.getCastLib(nameOrNumber),
      sound: channel => this.getSoundChannel(Number(channel)),
      fadeTo: (channel, volume, duration) => channel.fadeTo(volume, duration),
      // Director 4's commands for what Lingo controls:
      puppetSprite: (spriteOrChannel, isPuppet) => {
        const sprite =
          spriteOrChannel instanceof Sprite
            ? spriteOrChannel
            : this.getSprite(spriteOrChannel)
        sprite.puppet = isTrue(isPuppet)
      },
      puppetSound: (channel, member) => this.lingo.sound(channel).play(member),
      newObject: (target, ...args) => this.createObject(target, ...args),
      marker: offsetOrName =>
        typeof offsetOrName === 'string'
          ? this.getLabelFrame(offsetOrName)
          : this.getMarkerFrame(offsetOrName),
      doLingo: source => this.doLingo(string(source)),
      erase: member => member.erase(),
      rollOver: channel => this.getRollover(channel),
      // Restage plays one movie, without the others it could go to:
      go: (target, movie) => {
        if (movie === undefined) {
          // `go next` goes to the marker after the current one:
          this.goTo(
            target instanceof LingoSymbol
              ? this.getMarkerFrame(markerOffsets[target.name.toLowerCase()])
              : target
          )
        } else {
          throw new Error(`Unsupported movie: '${string(movie)}'.`)
        }
      },
      // `play` goes as `go` does, but ends the handlers that call it, as
      // Director holds them until `play done`, which Restage can't resume.
      // `play done` returns to the frame `play` came from:
      play: (...args) => {
        if (args.length) {
          const { frame } = this
          this.lingo.go(...args)
          this.playedFrames.push(frame)
        } else if (this.playedFrames.length) {
          this.goTo(this.playedFrames.pop())
        }
        throw aborted
      },
      abort: () => {
        throw aborted
      },
      // In a projector, `halt` quits:
      halt: () => {
        this.stop()
        throw aborted
      },
      // Without movies in windows, the stage is the only window, and stays:
      forget: () => {},
      cursor: value => {
        this.cursorValue = value
      },
      updateStage: () => this.render(),
      alert: text => this.alert(string(text)),
      nothing: () => {},
      pass,
      charPosToLoc: (member, position) => member.charPosToLoc(position),
      gotoNetPage: (url, target) =>
        this.openPage(this.getNetURL(string(url)), target && string(target)),
      put: (...values) => console.log(values.map(string).join(' ')),
      setVariable: (sprite, name, value) => sprite.setVariable(name, value),
      getVariable: (sprite, name) => sprite.getVariable(name),
      // Lists call each of their objects, only those with the handler:
      call: (handler, target, ...args) => {
        const name = string(handler)
        const targets = target instanceof LingoList ? [...target] : [target]
        return targets
          .filter(object => typeof object?.[name] === 'function')
          .map(object => object[name](...args))[0]
      },
      sendSprite: (sprite, event, ...args) =>
        (sprite instanceof Sprite ? sprite : this.getSprite(sprite))
          .callBehaviors(string(event), ...args),
      // The first sprite to answer gives the result:
      sendAllSprites: (event, ...args) =>
        Object.values(this.sprites)
          .map(sprite => sprite.callBehaviors(string(event), ...args))
          .find(result => result !== undefined),
      externalParamValue: name =>
        this.externalParams[string(name).toLowerCase()],
      preloadNetThing: url => this.preloadNetThing(string(url)),
      getNetText: (url, props) => this.getNetText(string(url), props),
      postNetText: (url, props) => this.postNetText(string(url), props),
      netAbort: idOrUrl => this.abortNet(idOrUrl),
      // Recording writes the sprites into the playhead's frame when it ends,
      // starting the first frame of an empty score, and moves the playhead
      // on, also past the score's end:
      beginRecording: () => {
        if (this.score.frames.length === 0) {
          this.score.frames.push(createFrame())
        }
      },
      endRecording: () => {
        const frame = this.score.frames[this.frame - 1]
        const spanIds = new Map(
          frame.sprites.map(({ channel, span }) => [channel, span])
        )
        const sprites = this.sprites.filter(sprite => sprite?.state.member)
        frame.sprites = sprites.map(sprite => {
          const record = sprite.getRecord(
            spanIds.get(sprite.channel) ??
            this.score.addSpan(sprite.channel, this.frame)
          )
          // The recorded sprites play from the score now:
          sprite.isPuppet = false
          sprite.spanId = record.span
          sprite.reset(record)
          return record
        })
        this.frame++
        this.enterSpans()
      },
      // The DirectXport Xtra writes bitmap members as image files, here
      // downloaded as the file the path names. It needs no registration:
      dxRegister: () => {},
      dXport: (name, path) => {
        const { image } = this.lingo.member(name)
        const fileName = string(path)
          .split(/[\\/:]/)
          .at(-1)
        this.saveFile(fileName, encodeGif(image))
      },
      getNthFileNameInFolder: (folder, number) => (
        this.getFileNames(string(folder))[number - 1] ?? ''
      ),
      netDone: id => this.getNetTask(id).isDone,
      netError: id => this.getNetTask(id).error,
      netTextResult: id => this.getNetTask(id).text,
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

// Net Lingo sends property lists as form fields:
function getFormData(props) {
  return new URLSearchParams(
    (props?.entries ?? []).map(([key, value]) => [string(key), string(value)])
  ).toString()
}

// Lingo's lines end with returns:
function convertLineBreaks(text) {
  return text.replace(/\r\n|\n/g, '\r')
}

// `the long time` has seconds, the others don't:
function formatTime(date, hasSeconds) {
  const pad = value => String(value).padStart(2, '0')
  const hours = date.getHours()
  return `${hours % 12 || 12}:${pad(date.getMinutes())}${
    hasSeconds ? `:${pad(date.getSeconds())}` : ''
  } ${hours < 12 ? 'AM' : 'PM'}`
}

function formatDate(date, format) {
  return date.toLocaleDateString('en-US', format)
}
