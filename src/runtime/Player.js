import { MovieCompiler } from '../lingo/compile.js'
import {
  createInstance,
  linkScript,
  linkScripts,
  newObject
} from '../lingo/linkScripts.js'
import { createVectorShape } from '../vectorShapes.js'
import { createFlash } from '../members.js'
import {
  LingoImage,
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
import { Multiuser } from './Multiuser.js'
import { Member } from './Member.js'
import { Sprite, callHandlers, getHandler, ownHandlers } from './Sprite.js'

// The Xtras Lingo can make instances of, with `new(xtra "name")`:
const xtras = { fileio: FileIO, multiuser: Multiuser }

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
    mouseEvents.some(name => getHandler(behavior, name))
  )
}

// A second click within the Mac's double-click time and a few pixels of the
// first is a double click:
const doubleClickTime = 500

// What `member()` gives for names and numbers no member has:
const missingMember = { castLib: 1, slot: -1, type: 'empty', name: '' }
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
      saveFile = () => {},
      openFile = () => Promise.resolve(null),
      hosts = {},
      openSocket = url => new WebSocket(url),
      openPage = () => {},
      playSound = () => {},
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
    this.saveFile = saveFile
    this.openFile = openFile
    // The servers of hosts the movie names, by host name:
    this.hosts = hosts
    this.openSocket = openSocket
    this.openPage = openPage
    this.playSound = playSound
    this.captureStage = captureStage
    // The parameters of the embedding page, by their lowercase names:
    this.externalParams = externalParams
    // The sounds Lingo gives the channels start with the next frame, as
    // Director mixes them, so the last one a frame gives each channel plays:
    this.soundsByChannel = new Map()
    // The files the user saves and opens, while the movie plays:
    this.userFiles = createStorage()
    this.sprites = []
    this.spansById = new Map(movie.score.spans.map(span => [span.id, span]))
    this.spanIds = []
    this.frame = 0
    this.hasGone = false
    this.toldSprite = null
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
    this.keyDownScript = ''
    this.keyUpScript = ''
    // The fetches of net Lingo, their ids counting from 1:
    this.netTasks = []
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
        this.callHandler(this.lingo.movie, 'prepareMovie')
        this.enterSpans()
      } else {
        // A `go` has entered its frame already, and skips the exitFrame of
        // the one it left, as in Director:
        if (!this.hasGone) {
          this.sendFrameEvent('exitFrame')
        }
        if (!this.hasGone) {
          this.frame = Math.min(this.frame + 1, this.movie.score.frames.length)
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
    for (const [channel, sound] of this.soundsByChannel) {
      this.playSound(channel, sound)
    }
    this.soundsByChannel.clear()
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
        this.getFlashSprites()
          .filter(sprite => sprite.buttonsEnabled)
          .map(sprite => sprite.getFlash().pressKey(key.charCodeAt(0)))
          .includes(true)
      )
      // A focused field of a Flash sprite takes typing the buttons leave, as
      // Flash has the keys, or else Director's fields and handlers do:
      const flash = this.getFlashSprites()
        .map(sprite => sprite.getFlash())
        .find(flash => flash.focusedField)
      if (flash) {
        if (!isPressed) {
          flash.typeKey(key)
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
          if (key === '\b') {
            member.text = member.text.slice(0, -1)
          } else if (key >= ' ' || key === '\r') {
            member.text += key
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
      const key = nameOrNumber.toLowerCase()
      member = this.movie.members.find(
        member => (
          member.slot !== null &&
          member.name.toLowerCase() === key &&
          (castLibNumber === undefined || member.castLib === castLibNumber)
        )
      )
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
    const data =
      type === 'vectorShape'
        ? createVectorShape()
        : type === 'flash'
          ? createFlash()
          : null
    if (data) {
      const member = this.movie.addMember({
        castLib: castLib.number,
        slot: null,
        type: 'xtra',
        name: '',
        ...data
      })
      return Member.get(this.movie, member)
    } else {
      throw new Error(`Unsupported member type: '${type}'.`)
    }
  }

  // Fetch a URL and tell the id of the fetch, which netDone(), netError() and
  // netTextResult() ask about. Errors are Director's codes:
  fetchNet(url, options, handleResponse) {
    const task = { isDone: false, error: '', text: '' }
    this.netTasks.push(task)
    const load = async () => {
      try {
        const response = await fetch(this.getNetURL(url), options)
        if (response.ok) {
          await handleResponse(response, task)
          task.error = 'OK'
        } else {
          // Requested object could not be found:
          task.error = 4165
        }
      } catch {
        // Connection could not be established with the remote host:
        task.error = 4146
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

  // getNetText() sends its properties in the URL, postNetText() as a form:
  getNetText(url, props) {
    const query = getFormData(props)
    const separator = url.includes('?') ? '&' : '?'
    return this.fetchNet(
      query ? url + separator + query : url,
      {},
      async (response, task) => {
        task.text = await response.text()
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
      task.text = await response.text()
    })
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
      const label = this.movie.score.labels.find(
        label => label.name.toLowerCase() === target.toLowerCase()
      )
      if (label) {
        this.enterFrame(label.frame)
      } else {
        throw new Error(`Unknown frame label: '${target}'.`)
      }
    } else if (target >= 1 && target <= this.movie.score.frames.length) {
      this.enterFrame(target)
    } else {
      throw new Error(`Invalid frame number: ${target}.`)
    }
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
      drawRect: rect(0, 0, stageWidth, stageHeight),
      rect: rect(0, 0, stageWidth, stageHeight),
      // The stage draws into a new image each time Lingo reads it:
      get image() {
        const { width, height, rgba } = player.captureStage()
        return new LingoImage(width, height, 32, rgba)
      }
    }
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
      stage,
      // Without movies in windows, the stage is always the active window:
      activeWindow: stage,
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
      // Idle events go out as often as Director likes, which changes nothing
      // here:
      idleHandlerPeriod: 0,
      // Lingo on Roman systems, which changes nothing here:
      romanLingo: true,
      maxInteger: 2 ** 31 - 1,
      // The screen shows millions of colours:
      colorDepth: 32,
      // `the number of member aName`, -1 for missing members:
      number: member => member.number,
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
      get keyDownScript() {
        return player.keyDownScript
      },
      set keyDownScript(script) {
        player.keyDownScript = string(script)
      },
      get keyUpScript() {
        return player.keyUpScript
      },
      set keyUpScript(script) {
        player.keyUpScript = string(script)
      },
      soundLevel: 7,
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
      sound: channel => ({
        play: member => this.soundsByChannel.set(Number(channel), member.member)
      }),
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
      sendAllSprites: (event, ...args) => {
        for (const sprite of Object.values(this.sprites)) {
          this.sendToSprite(sprite, string(event), ...args)
        }
      },
      externalParamValue: name =>
        this.externalParams[string(name).toLowerCase()],
      preloadNetThing: url => this.preloadNetThing(string(url)),
      getNetText: (url, props) => this.getNetText(string(url), props),
      postNetText: (url, props) => this.postNetText(string(url), props),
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

// Net Lingo sends property lists as form fields. Director left pluses as they
// were, which Vectorama writes for the spaces in its dates:
function getFormData(props) {
  return new URLSearchParams(
    (props?.entries ?? []).map(([key, value]) => [string(key), string(value)])
  )
    .toString()
    .replaceAll('%2B', '+')
}
