import { isInsideShape, readSwf } from '../swf.js'
import { runActions } from './ActionScript.js'
import { invertPoint, multiplyMatrices, transformRect } from '../matrix.js'
import { editText, getPositionAt, getRange } from '../editing.js'
import { layoutFlashField } from '../texts.js'

// A Flash member playing in a sprite: its root clip and the clips placed in
// it, each with its own timeline, display list and variables.
export class FlashMovie {
  // Variables come in the movie's URL, as the plugin took them:
  constructor(swf, { variables = [] } = {}) {
    // Members whose linked file isn't there play as an empty movie:
    this.movie = swf ? readSwf(swf) : createEmptyMovie()
    // Counts changes, so the stage knows when to draw the movie again:
    this.version = 0
    this.startTime = null
    this.tickCount = 0
    // Frame actions wait for their frame to be shown, getURL() requests for
    // the player to handle them:
    this.actionQueue = []
    this.urlRequests = []
    // The mouse in the movie's pixels, and the buttons it hovers and presses
    // as { clip, item }:
    this.mouse = null
    this.isMouseDown = false
    this.hoveredButton = null
    this.pressedButton = null
    this.drag = null
    // The input field that takes typing, as { clip, item }, and its selection
    // as [anchor, caret]:
    this.focusedField = null
    this.selection = null
    this.root = new Clip(this, this.movie, null)
    for (const [name, value] of variables) {
      this.root.setVariable(name, value)
    }
    this.runActionQueue()
  }

  // Play the frames that are due at `time`, at the movie's own frame rate:
  update(time) {
    this.startTime ??= time
    const dueCount = Math.floor(
      (time - this.startTime) * this.movie.frameRate / 1000
    )
    // After a long pause, play on from now instead of catching up:
    this.tickCount = Math.max(this.tickCount, dueCount - 10)
    while (this.tickCount < dueCount) {
      this.root.tick()
      this.runActionQueue()
      this.tickCount++
    }
  }

  runActionQueue() {
    while (this.actionQueue.length) {
      const [clip, actions] = this.actionQueue.shift()
      for (const bytes of actions) {
        runActions(bytes, clip)
      }
    }
  }

  goToFrame(frame) {
    this.root.goToFrame(frame)
    this.runActionQueue()
  }

  play() {
    this.root.isPlaying = true
  }

  stop() {
    this.root.isPlaying = false
  }

  // Properties of clips by their path, as Lingo's setFlashProperty() sets
  // them. The root is '':
  setProperty(path, name, value) {
    this.root.getClip(path)?.setProperty(name, value)
  }

  getProperty(path, name) {
    return this.root.getClip(path)?.getProperty(name)
  }

  getUrl(url, window) {
    this.urlRequests.push({ url, window })
  }

  // loadMovie() empties its clip until the movie arrives:
  async loadMovie(url, clip) {
    clip.loadMovie({ frames: [] })
    const response = await fetch(url)
    clip.loadMovie(readSwf(new Uint8Array(await response.arrayBuffer())))
  }

  startDrag(clip, isCentered, bounds) {
    const [x, y] = clip.parent.getMouse()
    const offset = isCentered
      ? [0, 0]
      : [clip.getProperty('x') - x, clip.getProperty('y') - y]
    this.drag = { clip, offset, bounds }
    this.updateDrag()
  }

  stopDrag() {
    this.drag = null
  }

  updateDrag() {
    const { clip, offset, bounds } = this.drag
    const [x, y] = clip.parent.getMouse()
    const [left, top, right, bottom] = bounds ?? [
      -Infinity,
      -Infinity,
      Infinity,
      Infinity
    ]
    clip.setProperty('x', Math.min(Math.max(x + offset[0], left), right))
    clip.setProperty('y', Math.min(Math.max(y + offset[1], top), bottom))
  }

  // The topmost button at a point in the movie's pixels:
  getButtonAt(x, y) {
    return this.root.getItemAt(
      x,
      y,
      (clip, { character }, x, y) => (
        character?.type === 'button' && clip.isInsideButton(character, x, y)
      )
    )
  }

  // The topmost input field at a point in the movie's pixels:
  getFieldAt(x, y) {
    return this.root.getItemAt(
      x,
      y,
      (clip, { character }, x, y) => (
        character?.type === 'editText' &&
        !character.isReadOnly &&
        isInsideRect(character.rect, x, y)
      )
    )
  }

  // Follow the mouse, at a point in the movie's pixels or null while it's
  // elsewhere. As in Flash, a pressed button holds the mouse until it's
  // released, and only movements roll over buttons:
  updateMouse(point, isDown) {
    this.mouse = point ?? this.mouse
    const button = point && this.getButtonAt(...point)
    const { hoveredButton, pressedButton } = this
    const isOver = ({ clip, item }) => !!point && clip.isMouseOver(item)
    if (isDown !== this.isMouseDown) {
      this.isMouseDown = isDown
      if (isDown) {
        this.pressedButton = button
        // Clicks focus the input field under the mouse, or none, and put the
        // caret where they are:
        this.focusedField = point && this.getFieldAt(...point)
        if (this.focusedField) {
          const position = this.getFieldPosition()
          this.selection = [position, position]
        }
        this.version++
        this.fireButton(button, 'press')
      } else {
        // Whatever is under the released mouse is hovered without a rollOver:
        this.pressedButton = null
        this.hoveredButton = button
        if (pressedButton) {
          this.fireButton(
            pressedButton,
            isOver(pressedButton) ? 'release' : 'releaseOutside'
          )
        }
      }
    } else if (isDown) {
      // Dragging from a click in a field selects its text:
      if (this.focusedField && point) {
        this.selection = [this.selection[0], this.getFieldPosition()]
        this.version++
      }
      if (
        pressedButton &&
        isOver(pressedButton) !== (pressedButton.item.buttonState === 'down')
      ) {
        this.fireButton(
          pressedButton,
          isOver(pressedButton) ? 'dragOver' : 'dragOut'
        )
      }
    } else if (button?.item !== hoveredButton?.item) {
      this.hoveredButton = button
      this.fireButton(hoveredButton, 'rollOut')
      this.fireButton(button, 'rollOver')
    }
    // Show the pressed button down while the mouse is over it, the hovered
    // one over, and the ones they leave up:
    const getState = ({ item }) =>
      item === this.pressedButton?.item
        ? isOver(this.pressedButton)
          ? 'down'
          : 'up'
        : item === this.hoveredButton?.item && !isDown
          ? 'over'
          : 'up'
    for (const button of [
      hoveredButton,
      pressedButton,
      this.hoveredButton,
      this.pressedButton
    ]) {
      button?.clip.setButtonState(button.item, getState(button))
    }
    if (this.drag) {
      this.updateDrag()
    }
    this.runActionQueue()
  }

  // Buttons take their keys wherever the mouse is, and tell whether one
  // did:
  pressKey(keyCode) {
    let isPressed = false
    for (const { clip, item } of this.root.getButtons()) {
      for (const action of item.character.actions) {
        if (action.keyCode === keyCode) {
          runActions(action.bytes, clip)
          isPressed = true
        }
      }
    }
    this.runActionQueue()
    return isPressed
  }

  // The focused field takes typed characters at its caret, and the keys that
  // edit it. Fields with embedded fonts take only the characters these have,
  // and new lines only fields with several:
  typeKey(key, modifiers = {}) {
    const { isMultiline } = this.focusedField.item.character
    const isTyped = key.length === 1 && key >= ' ' && !modifiers.commandDown
    const char = isTyped ? this.getFieldChar(key) : key
    if (key === '\t') {
      this.focusNextField(modifiers.shiftDown)
    } else if (char && (char !== '\r' || isMultiline)) {
      const { text, selection } = editText(
        this.getFieldText(),
        this.getFieldSelection(),
        char,
        modifiers,
        this.getFieldLines()
      )
      this.setFieldText(text, selection)
    }
  }

  // Tab focuses the next input field and Shift-Tab the previous one, from top
  // to bottom and left to right, as Flash 5 orders them, selecting its text:
  focusNextField(isBackward) {
    const fields = this.root
      .getFields()
      .sort(
        ({ rect: rect1 }, { rect: rect2 }) => (
          rect1[1] - rect2[1] || rect1[0] - rect2[0]
        )
      )
    const index = fields.findIndex(
      ({ item }) => item === this.focusedField.item
    )
    const { length } = fields
    this.focusedField =
      fields[(index + (isBackward ? -1 : 1) + length) % length]
    this.selection = [0, this.getFieldText().length]
    this.version++
  }

  // Pasted text replaces the selection, as much as the field takes of it:
  pasteText(string) {
    const { maxLength, isMultiline } = this.focusedField.item.character
    const text = this.getFieldText()
    const [start, end] = getRange(this.getFieldSelection())
    const chars = [...string]
      .map(char =>
        char === '\r' || char === '\n'
          ? isMultiline && '\r'
          : this.getFieldChar(char)
      )
      .filter(Boolean)
      .slice(0, (maxLength ?? Infinity) - text.length + end - start)
      .join('')
    const position = start + chars.length
    this.setFieldText(text.slice(0, start) + chars + text.slice(end), [
      position,
      position
    ])
  }

  getSelectedText() {
    const [start, end] = getRange(this.getFieldSelection())
    return this.getFieldText().slice(start, end)
  }

  getFieldText() {
    const { clip, item } = this.focusedField
    return String(clip.getVariable(item.character.variable) ?? '')
  }

  // Texts longer than the field takes stay as they were:
  setFieldText(text, selection) {
    const { clip, item } = this.focusedField
    const { variable, maxLength } = item.character
    if (text.length <= (maxLength ?? Infinity)) {
      clip.setVariable(variable, text)
      this.selection = selection
    }
  }

  // Scripts may change the text under the selection:
  getFieldSelection() {
    const { length } = this.getFieldText()
    return this.selection.map(position => Math.min(position, length))
  }

  getFieldLines() {
    const { clip, item } = this.focusedField
    const font = clip.movie.characters.get(item.character.fontId)
    return layoutFlashField(item.character, this.getFieldText(), font)
  }

  // The position in the focused field's text nearest to the mouse:
  getFieldPosition() {
    const { clip, item } = this.focusedField
    const [x, y] = invertPoint(item.matrix, ...clip.getMouse())
    return getPositionAt(this.getFieldLines(), x, y)
  }

  // A character as the field's embedded font has it, or in the other case
  // when it has only that, as fonts with small letters only type them for
  // capitals. Flash 5 fonts code their characters in Windows Latin-1:
  getFieldChar(char) {
    const { clip, item } = this.focusedField
    const { usesOutlines, fontId } = item.character
    if (usesOutlines) {
      const font = clip.movie.characters.get(fontId)
      const chars = new TextDecoder('windows-1252').decode(
        Uint8Array.from(font.codes)
      )
      return (
        [char, char.toLowerCase(), char.toUpperCase()].find(other =>
          chars.includes(other)
        ) ?? null
      )
    } else {
      return char
    }
  }

  fireButton(button, condition) {
    if (button) {
      for (const { conditions, bytes } of button.item.character.actions) {
        if (conditions & buttonConditions[condition]) {
          runActions(bytes, button.clip)
        }
      }
    }
  }

  // Whether a point in the movie's pixels lies on anything it shows:
  hitTest(x, y) {
    return this.root.hitTest(x, y)
  }
}

export class Clip {
  constructor(flash, timeline, parent) {
    this.flash = flash
    this.timeline = timeline
    this.parent = parent
    // The movie whose characters the clip places, which loadMovie() changes:
    this.movie = parent?.movie ?? flash.movie
    // The display list item that shows the clip in its parent:
    this.item = null
    this.variables = new Map()
    // Display list items by depth: { id, character, matrix, colorTransform,
    // name, clip } with `clip` for placed sprites:
    this.items = new Map()
    this.frame = 0
    this.isPlaying = true
    this.enterFrame(1)
  }

  get name() {
    return this.item?.name ?? null
  }

  get frameCount() {
    return this.timeline.frames.length
  }

  // Clips that the frame places show their first frame until the next one,
  // as in Flash:
  tick() {
    const clips = new Set(this.items.values().map(({ clip }) => clip))
    if (this.isPlaying && this.frameCount > 1) {
      this.enterFrame(this.frame < this.frameCount ? this.frame + 1 : 1)
    }
    for (const { clip } of this.items.values()) {
      if (clip && clips.has(clip)) {
        clip.tick()
      }
    }
  }

  // Frames by number or label:
  goToFrame(frame) {
    const number = this.getFrameNumber(frame)
    if (number > 0) {
      this.enterFrame(Math.min(number, this.frameCount))
    }
  }

  getFrameNumber(frame) {
    return typeof frame === 'number'
      ? frame
      : this.timeline.frames.findIndex(({ label }) => label === frame) + 1
  }

  // Run a frame's actions now, without going there, as Flash 4's call() does.
  // Frames may name their clip, as in '/menu:setValue':
  callFrame(frame) {
    const [clip, name] =
      typeof frame === 'string' && frame.includes(':')
        ? this.resolvePath(frame)
        : [this, frame]
    const number = clip?.getFrameNumber(
      typeof name === 'string' && /^\d+$/.test(name) ? Number(name) : name
    )
    for (const bytes of clip?.timeline.frames[number - 1]?.actions ?? []) {
      runActions(bytes, clip)
    }
  }

  // Going back replays the display list from the first frame, as Flash does,
  // keeping the items that stay on with their clips and what scripts did to
  // them. Staying on a frame doesn't run its actions again:
  enterFrame(frame) {
    let previousItems = null
    if (frame < this.frame || this.frame === 0) {
      previousItems = this.items
      this.items = new Map()
      this.frame = 0
    }
    for (let i = this.frame; i < frame; i++) {
      this.runCommands(this.timeline.frames[i]?.commands ?? [], previousItems)
    }
    if (frame !== this.frame) {
      const actions = this.timeline.frames[frame - 1]?.actions ?? []
      this.frame = frame
      this.flash.version++
      if (actions.length) {
        this.flash.actionQueue.push([this, actions])
      }
    }
  }

  // A movie replaces what the clip shows and its variables, in its place:
  loadMovie(movie) {
    this.movie = movie
    this.timeline = movie
    this.items = new Map()
    this.variables = new Map()
    this.frame = 0
    this.flash.version++
    if (this.frameCount > 0) {
      this.enterFrame(1)
    }
  }

  // Properties as ActionScript and Lingo name them. Scales and alpha are
  // percentages:
  getProperty(name) {
    const { item } = this
    const [a, b, c, d, x, y] = item?.matrix ?? [1, 0, 0, 1, 0, 0]
    return name === 'x'
      ? x
      : name === 'y'
        ? y
        : name === 'scaleX'
          ? Math.hypot(a, b) * 100
          : name === 'scaleY'
            ? Math.hypot(c, d) * 100
            : name === 'rotation'
              ? Math.atan2(b, a) * 180 / Math.PI
              : name === 'alpha'
                ? (item?.colorTransform?.multiply[3] ?? 1) * 100
                : name === 'visible'
                  ? toFlag(item?.isVisible ?? true)
                  : name === 'currentFrame'
                    ? this.frame
                    : name === 'totalFrames' || name === 'framesLoaded'
                      ? this.frameCount
                      : name === 'width' || name === 'height'
                        ? getSize(
                            transformRect(item?.matrix, this.getBounds())
                          )[name === 'width' ? 0 : 1]
                        : name === 'name'
                          ? (this.name ?? '')
                          : name === 'target'
                            ? this.getPath()
                            : name === 'mouseX' || name === 'mouseY'
                              ? this.getMouse()[name === 'mouseX' ? 0 : 1]
                              : ''
  }

  setProperty(name, value) {
    const { item } = this
    if (item) {
      item.isScripted = true
      const number = Number(value) || 0
      const { matrix } = item
      if (name === 'x') {
        matrix[4] = number
      } else if (name === 'y') {
        matrix[5] = number
      } else if (name === 'scaleX' || name === 'scaleY') {
        // Scale the column of the axis, keeping its rotation:
        const i = name === 'scaleX' ? 0 : 2
        const angle = Math.atan2(matrix[i + 1], matrix[i])
        matrix[i] = Math.cos(angle) * number / 100
        matrix[i + 1] = Math.sin(angle) * number / 100
      } else if (name === 'visible') {
        item.isVisible = !!number
      } else if (name === 'alpha') {
        item.colorTransform = {
          multiply: [1, 1, 1, number / 100],
          add: [0, 0, 0, 0],
          ...item.colorTransform,
          ...(item.colorTransform && {
            multiply: [
              ...item.colorTransform.multiply.slice(0, 3),
              number / 100
            ]
          })
        }
      } else if (name !== 'highQuality' && name !== 'quality') {
        throw new Error(`Unsupported Flash property: '${name}'.`)
      }
      this.flash.version++
    }
  }

  // Slash paths from the root, as _target gives them:
  getPath() {
    return this.parent
      ? `${this.parent.getPath().replace(/\/$/, '')}/${this.name}`
      : '/'
  }

  // The mouse in the clip's own coordinates:
  getMouse() {
    const [x, y] = this.parent
      ? this.parent.getMouse()
      : this.flash.mouse ?? [0, 0]
    return this.item ? invertPoint(this.item.matrix, x, y) : [x, y]
  }

  runCommands(commands, previousItems) {
    const { characters } = this.movie
    for (const command of commands) {
      const { type, depth, id } = command
      const previous = this.items.get(depth)
      if (type === 'remove') {
        this.items.delete(depth)
      } else if (id !== null && id === previousItems?.get(depth)?.id) {
        const item = previousItems.get(depth)
        previousItems.delete(depth)
        placeItem(item, command)
        this.items.set(depth, item)
      } else if (id !== null && id !== previous?.id) {
        const character = characters.get(id)
        // Text fields set their variable to their text, unless it has one:
        if (
          character?.type === 'editText' &&
          this.getVariable(character.variable) === undefined
        ) {
          this.setVariable(character.variable, character.text)
        }
        // A move that brings a new character keeps what the tag leaves out:
        const item = {
          id,
          character,
          matrix: previous?.matrix ?? [1, 0, 0, 1, 0, 0],
          isVisible: true,
          colorTransform: previous?.colorTransform,
          // Masks clip the items above them, up to their clip depth:
          clipDepth: command.clipDepth,
          clip: null
        }
        placeItem(item, command)
        if (character?.type === 'sprite') {
          item.clip = new Clip(this.flash, character, this)
          item.clip.item = item
        } else if (character?.type === 'button') {
          this.setButtonState(item, 'up')
        }
        this.items.set(depth, item)
      } else {
        placeItem(previous, command)
      }
      this.flash.version++
    }
  }

  // Buttons show the records of their state, or else of the up state. Sprites
  // in them start anew whenever their state shows:
  setButtonState(item, state) {
    if (state !== item.buttonState) {
      const { characters } = this.movie
      const { records } = item.character
      const getRecords = state => records.filter(({ states }) => states[state])
      item.buttonState = state
      item.stateRecords = getRecords(state).length
        ? getRecords(state)
        : getRecords('up')
      item.stateClips = new Map(
        item.stateRecords
          .filter(({ id }) => characters.get(id)?.type === 'sprite')
          .map(record => {
            const clip = new Clip(this.flash, characters.get(record.id), this)
            clip.item = { matrix: [...record.matrix], isVisible: true }
            return [record, clip]
          })
      )
      this.flash.version++
    }
  }

  // The rect around what the clip shows, in its own coordinates:
  getBounds() {
    const rects = [...this.items.values()]
      .filter(({ isVisible, clipDepth }) => isVisible && !clipDepth)
      .map(({ character, matrix, clip }) =>
        transformRect(matrix, clip ? clip.getBounds() : character?.rect)
      )
      .filter(Boolean)
    return rects.length
      ? [
          Math.min(...rects.map(rect => rect[0])),
          Math.min(...rects.map(rect => rect[1])),
          Math.max(...rects.map(rect => rect[2])),
          Math.max(...rects.map(rect => rect[3]))
        ]
      : null
  }

  hitTest(x, y) {
    return [...this.items.values()].some(
      ({ character, matrix, clip, isVisible, clipDepth }) => {
        const [localX, localY] = invertPoint(matrix, x, y)
        const type = character?.type
        // Masks show nothing to hit themselves:
        return !isVisible || clipDepth
          ? false
          : type === 'shape'
            ? isInsideShape(character, localX, localY)
            : type === 'sprite'
              ? clip.hitTest(localX, localY)
              : type === 'button'
                ? this.isInsideButton(character, localX, localY)
                : type === 'text' || type === 'editText'
                  ? isInsideRect(character.rect, localX, localY)
                  : false
      }
    )
  }

  // The topmost item at a point in the clip's coordinates that `isHit` takes,
  // as { clip, item }:
  getItemAt(x, y, isHit) {
    const items = [...this.items].sort(([depth1], [depth2]) => depth2 - depth1)
    for (const [, item] of items) {
      if (item.isVisible && !item.clipDepth) {
        const [localX, localY] = invertPoint(item.matrix, x, y)
        const found = item.clip
          ? item.clip.getItemAt(localX, localY, isHit)
          : isHit(this, item, localX, localY)
            ? { clip: this, item }
            : null
        if (found) {
          return found
        }
      }
    }
    return null
  }

  getButtons() {
    return [...this.items.values()].flatMap(item =>
      item.clip
        ? item.clip.getButtons()
        : item.character?.type === 'button'
          ? [{ clip: this, item }]
          : []
    )
  }

  // The input fields in the clip and the clips it holds, with their rects in
  // the movie:
  getFields(matrix = [1, 0, 0, 1, 0, 0]) {
    return [...this.items.values()].flatMap(item => {
      const itemMatrix = multiplyMatrices(matrix, item.matrix)
      const { character } = item
      return item.clip
        ? item.clip.getFields(itemMatrix)
        : character?.type === 'editText' && !character.isReadOnly
          ? [
              {
                clip: this,
                item,
                rect: transformRect(itemMatrix, character.rect)
              }
            ]
          : []
    })
  }

  isMouseOver(item) {
    const [x, y] = invertPoint(item.matrix, ...this.getMouse())
    return this.isInsideButton(item.character, x, y)
  }

  // Buttons are hit where the records of their hit state are:
  isInsideButton(button, x, y) {
    return button.records.some(
      ({ states, id, matrix }) => (
        states.hit && this.isInsideCharacter(id, ...invertPoint(matrix, x, y))
      )
    )
  }

  // Button states show shapes, texts and sprites by their ids:
  isInsideCharacter(id, x, y) {
    const character = this.movie.characters.get(id)
    return character?.type === 'shape'
      ? isInsideShape(character, x, y)
      : isInsideRect(character?.rect ?? [0, 0, 0, 0], x, y)
  }

  // Variables live on the clip that owns them. Text fields read them by name,
  // with Flash 4's slash paths to other clips. Their names ignore case:
  getVariable(name) {
    const [clip, key] = this.resolvePath(name)
    return clip?.variables.get(key.toLowerCase())
  }

  setVariable(name, value) {
    const [clip, key] = this.resolvePath(name)
    clip?.variables.set(key.toLowerCase(), value)
    this.flash.version++
  }

  resolvePath(path) {
    const index = path.lastIndexOf(':')
    if (index >= 0) {
      return [this.getClip(path.slice(0, index)), path.slice(index + 1)]
    } else {
      return [this, path]
    }
  }

  // '/a/b' from the root, 'a/b' from this clip, '..' to the parent, and
  // _root and _parent as Flash 5 names them:
  getClip(path) {
    let clip = path.startsWith('/') ? this.flash.root : this
    for (const name of path.split('/').filter(Boolean)) {
      clip =
        name === '_root' || name === '_level0'
          ? this.flash.root
          : name === '..' || name === '_parent'
            ? clip?.parent
            : [...(clip?.items.values() ?? [])].find(item => item.name === name)
                ?.clip
    }
    return clip ?? null
  }
}

// The bits of button actions' conditions, by Flash's event names:
const buttonConditions = {
  rollOver: 0x01,
  rollOut: 0x02,
  press: 0x04,
  release: 0x08,
  dragOut: 0x10,
  dragOver: 0x20,
  releaseOutside: 0x40
}

// Moves change what they give of items, places that keep an item when going
// back set all of it anew. The timeline stops moving and colouring items once
// scripts or drags change them, as in Flash:
function placeItem(item, { isMove, matrix, colorTransform, name }) {
  if (!item.isScripted) {
    item.matrix = matrix
      ? [...matrix]
      : isMove
        ? item.matrix
        : [1, 0, 0, 1, 0, 0]
    item.colorTransform = isMove
      ? colorTransform ?? item.colorTransform
      : colorTransform
  }
  item.name = name ?? item.name
}

function getSize(rect) {
  return rect ? [rect[2] - rect[0], rect[3] - rect[1]] : [0, 0]
}

function isInsideRect([left, top, right, bottom], x, y) {
  return x >= left && x < right && y >= top && y < bottom
}

function toFlag(value) {
  return value ? 1 : 0
}

function createEmptyMovie() {
  return {
    rect: [0, 0, 0, 0],
    frameRate: 12,
    frameCount: 1,
    background: null,
    characters: new Map(),
    frames: [{ label: null, commands: [], actions: [] }]
  }
}
