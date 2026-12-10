import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FlashMovie } from '../src/runtime/FlashMovie.js'
import {
  cellsSwf,
  chooserSwf,
  statesSwf,
  clipsSwf,
  consoleSwf,
  dateSwf,
  loaderSwf,
  maskSwf,
  messageSwf,
  rectangleSwf
} from './helpers/swf.js'

test('places the first frame', () => {
  const { root } = new FlashMovie(consoleSwf)
  assert.equal(root.frame, 1)
  assert.deepEqual(
    [...root.items.values()].map(({ character }) => character.type),
    ['editText']
  )
})

test('plays nested clips on their own timelines', () => {
  const flash = new FlashMovie(chooserSwf)
  const clips = [...flash.root.items.values()].filter(({ clip }) => clip)
  assert.ok(clips.length > 0)
  for (const { clip } of clips) {
    assert.equal(clip.frame, 1)
    assert.equal(clip.parent, flash.root)
  }
})

test('keeps variables on clips, by path', () => {
  const flash = new FlashMovie(chooserSwf)
  const { root } = flash
  const { name, clip } = [...root.items.values()].find(item => item.name)
  root.setVariable('text', 'hello')
  root.setVariable(`${name}:value`, 42)
  assert.deepEqual(
    [root.getVariable('text'), clip.getVariable('value')],
    ['hello', 42]
  )
  assert.equal(clip.getVariable('/:text'), 'hello')
  assert.equal(clip.getVariable('..:text'), 'hello')
})

test('reads variables whatever their case, as Flash 4 does', () => {
  const { root } = new FlashMovie(chooserSwf)
  root.setVariable('xScale', 0.5)
  assert.equal(root.getVariable('xscale'), 0.5)
})

test('replays the display list when going back', () => {
  const flash = new FlashMovie(consoleSwf)
  const { root } = flash
  root.enterFrame(root.frameCount)
  root.enterFrame(1)
  assert.equal(root.items.size, 1)
})

test('places items anew when going back, as their first frame has them', () => {
  const { root } = new FlashMovie(clipsSwf)
  const width = root.getClip('width')
  // The arrow turns white on frame 4, and black again on frame 1:
  const getArrowColors = () =>
    [...width.items.values()].map(({ colorTransform }) => colorTransform)
  const colors = getArrowColors()
  width.enterFrame(4)
  assert.notDeepEqual(getArrowColors(), colors)
  width.enterFrame(1)
  assert.deepEqual(getArrowColors(), colors)
})

test('keeps the transform of the depth when a move replaces its character', () => {
  // The display moves a bar into the place of its square:
  const flash = new FlashMovie(clipsSwf)
  const display = flash.root.getClip('display')
  const { matrix } = display.items.get(1)
  display.goToFrame(2)
  assert.equal(display.items.get(1).id, 4)
  assert.deepEqual(display.items.get(1).matrix, matrix)
})

test('keeps clips and what scripts did to them when going back', () => {
  const flash = new FlashMovie(chooserSwf)
  const { root } = flash
  const { name, clip } = [...root.items.values()].find(item => item.name)
  clip.setVariable('value', 42)
  flash.setProperty(name, 'alpha', 50)
  root.enterFrame(root.frameCount)
  root.enterFrame(1)
  assert.ok(root.getClip(name) === clip)
  assert.deepEqual(
    [clip.getVariable('value'), flash.getProperty(name, 'alpha')],
    [42, 50]
  )
})

test('types into the input field it focuses', () => {
  const flash = new FlashMovie(messageSwf)
  flash.updateMouse([50, 40], true)
  flash.updateMouse([50, 40], false)
  for (const key of 'hi!\b?') {
    flash.typeKey(key)
  }
  assert.equal(flash.root.getVariable('message'), 'hi?')
  // A click elsewhere takes the focus away, and its caret with it:
  const { version } = flash
  flash.updateMouse(null, true)
  assert.equal(flash.focusedField, null)
  assert.notEqual(flash.version, version)
})

test('types only what the embedded font of the field has', () => {
  const flash = new FlashMovie(messageSwf)
  flash.updateMouse([50, 40], true)
  flash.updateMouse([50, 40], false)
  // Its font has no capitals, which type as small letters, and no 'ß':
  for (const key of 'Grüße!') {
    flash.typeKey(key)
  }
  assert.equal(flash.root.getVariable('message'), 'grüe!')
})

test('edits its focused field at the caret and the selection', () => {
  const flash = new FlashMovie(messageSwf)
  const { root } = flash
  const type = (keys, modifiers) => {
    for (const key of keys) {
      flash.typeKey(key, modifiers)
    }
  }
  root.setVariable('message', 'hello')
  // A click at the field's left edge puts the caret before the text:
  flash.updateMouse([11, 40], true)
  flash.updateMouse([11, 40], false)
  type('x')
  assert.equal(root.getVariable('message'), 'xhello')
  // A drag to its right selects all of it:
  flash.updateMouse([11, 40], true)
  flash.updateMouse([150, 40], true)
  flash.updateMouse([150, 40], false)
  assert.equal(flash.getSelectedText(), 'xhello')
  type(['ArrowRight', 'ArrowLeft'])
  type(['ArrowLeft'], { shiftDown: true })
  type('y')
  assert.equal(root.getVariable('message'), 'xhelyo')
  type('a', { commandDown: true })
  flash.pasteText('Grüße')
  assert.equal(root.getVariable('message'), 'grüe')
})

test('tabs to the next input field and selects its text', () => {
  const flash = new FlashMovie(dateSwf)
  const { root } = flash
  root.setVariable('m', '12')
  root.setVariable('mm', '30')
  // Click into the year, then tab on to the month, which takes its typing
  // in place of its text:
  flash.updateMouse([10, 8], true)
  flash.updateMouse([10, 8], false)
  flash.typeKey('\t')
  assert.equal(flash.getSelectedText(), '12')
  flash.typeKey('3')
  assert.equal(root.getVariable('m'), '3')
  // Shift-Tab goes back, from the year round to the minutes:
  flash.typeKey('\t', { shiftDown: true })
  flash.typeKey('\t', { shiftDown: true })
  assert.equal(flash.getSelectedText(), '30')
})

test('keeps masks out of hits', () => {
  // The square masks the bar, which fills 48 pixels across:
  const flash = new FlashMovie(maskSwf)
  assert.equal(flash.root.items.get(1).clipDepth, 3)
  assert.equal(flash.hitTest(20, 10), true)
  assert.equal(flash.hitTest(100, 100), false)
})

test('goes to frames and labels, playing or stopped', () => {
  const flash = new FlashMovie(consoleSwf)
  flash.stop()
  flash.goToFrame(3)
  flash.update(0)
  flash.update(1000)
  assert.equal(flash.root.frame, 3)
  flash.play()
  flash.update(1000 + 1000 / flash.movie.frameRate)
  assert.equal(flash.root.frame, 4)
  // Labels name frames in clips:
  const chooser = new FlashMovie(chooserSwf)
  const { clip } = [...chooser.root.items.values()].find(
    ({ clip }) =>
      clip?.timeline.frames.some(({ label }) => label === 'setColor')
  )
  clip.goToFrame('setColor')
  assert.equal(clip.timeline.frames[clip.frame - 1].label, 'setColor')
})

test('counts changes, to draw them again', () => {
  const flash = new FlashMovie(consoleSwf)
  const { version } = flash
  flash.root.setVariable('text', 'hello')
  assert.ok(flash.version > version)
})

test('sets properties of named clips', () => {
  const flash = new FlashMovie(chooserSwf)
  const { name, clip } = [...flash.root.items.values()].find(item => item.name)
  flash.setProperty(name, 'scaleX', 50)
  flash.setProperty(name, 'visible', false)
  assert.deepEqual(
    [
      clip.item.matrix[0],
      clip.item.isVisible,
      flash.getProperty(name, 'scaleX')
    ],
    [0.5, false, 50]
  )
})

test('shows the first frame of the clips it places until the next frame', () => {
  // The movie places its cell on its second frame, which removes its button
  // on its own second frame:
  const flash = new FlashMovie(cellsSwf)
  const frameTime = 1000 / flash.movie.frameRate
  flash.update(0)
  flash.update(frameTime * 1.5)
  assert.equal(flash.root.getButtons().length, 1)
  flash.update(frameTime * 2.5)
  assert.equal(flash.root.getButtons().length, 0)
})

test('runs the actions of the frames it shows', () => {
  const flash = new FlashMovie(consoleSwf)
  flash.goToFrame(2)
  flash.root.setVariable('text', 'hello')
  flash.goToFrame(1)
  assert.equal(flash.root.getVariable('output'), 'hello')
  // Frame 3 shows the cursor, frame 5 loops back to 1:
  flash.goToFrame(3)
  assert.equal(flash.root.getVariable('output'), 'hello_')
  flash.goToFrame(5)
  assert.equal(flash.root.frame, 1)
})

test(`doesn't run the actions of frames again when staying on them`, () => {
  const flash = new FlashMovie(consoleSwf)
  flash.root.setVariable('output', 'hello')
  flash.goToFrame(1)
  assert.equal(flash.root.getVariable('output'), 'hello')
})

test('calls frames of named clips and sends getURL() on', () => {
  const flash = new FlashMovie(chooserSwf)
  flash.update(0)
  for (let time = 0; time < 1000; time += 50) {
    flash.update(time)
  }
  assert.ok(flash.urlRequests.length > 0)
  assert.equal(flash.urlRequests[0].url, 'lingo: setColor()')
})

// A point on a button, by its character:
function findButtonPoint(flash, id) {
  const [left, top, right, bottom] = flash.movie.rect
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      if (flash.getButtonAt(x, y)?.item.id === id) {
        return [x, y]
      }
    }
  }
  return null
}

test(`skips the timeline actions sent to targets it can't find`, () => {
  // The menu sends frame 1 to a missing clip. Flash skips that, so the menu
  // doesn't go back:
  const flash = new FlashMovie(clipsSwf)
  for (let time = 0; time < 500; time += 50) {
    flash.update(time)
  }
  assert.equal(flash.root.getClip('menu').frame, 3)
})

test('runs button actions on release', () => {
  // The colour chooser's red swatch:
  const flash = new FlashMovie(chooserSwf)
  const point = findButtonPoint(flash, 2)
  const picker = flash.root.getClip('picker')
  const getColor = () => ['r', 'g', 'b'].map(name => picker.getVariable(name))
  picker.setVariable('r', '0')
  flash.updateMouse(point, false)
  flash.updateMouse(point, true)
  assert.equal(picker.getVariable('r'), '0')
  flash.updateMouse(point, false)
  assert.deepEqual(getColor(), ['255', '0', '0'])
})

test('shows the states of buttons under the mouse', () => {
  const flash = new FlashMovie(chooserSwf)
  const point = findButtonPoint(flash, 2)
  const { item } = flash.getButtonAt(...point)
  assert.equal(item.buttonState, 'up')
  flash.updateMouse(point, false)
  assert.equal(item.buttonState, 'over')
  flash.updateMouse(point, true)
  assert.equal(item.buttonState, 'down')
  flash.updateMouse(null, false)
  assert.equal(item.buttonState, 'up')
})

test('shows only the records of a button state', () => {
  // Director 8.5 shows the over and down states, and nothing for a state
  // without records, and the up state when the mouse leaves pressed buttons:
  const flash = new FlashMovie(statesSwf)
  const getShown = (point, isDown) => {
    flash.updateMouse(point, isDown)
    return flash.getButtonAt(...point).item.stateRecords.map(({ id }) => id)
  }
  assert.deepEqual(getShown([20, 20], false), [2])
  assert.deepEqual(getShown([20, 20], true), [3])
  flash.updateMouse([20, 20], false)
  assert.deepEqual(getShown([70, 20], false), [])
  assert.deepEqual(getShown([70, 20], true), [3])
  flash.updateMouse([70, 38], true)
  const { item } = flash.getButtonAt(70, 20)
  assert.deepEqual(
    item.stateRecords.map(({ id }) => id),
    [1]
  )
})

test('drags clips while their button is pressed', () => {
  // The colour chooser's pad drags its mouse position clip:
  const flash = new FlashMovie(chooserSwf)
  const [x, y] = findButtonPoint(flash, 4)
  const dragged = flash.getButtonAt(x, y).clip.getClip('../mousepos')
  flash.updateMouse([x, y], false)
  flash.updateMouse([x, y], true)
  flash.updateMouse([x + 5, y + 3], true)
  assert.deepEqual(dragged.item.matrix.slice(4), dragged.parent.getMouse())
})

test('runs the actions of buttons for their keys', () => {
  // Enter sends the message window's message:
  const flash = new FlashMovie(messageSwf)
  flash.pressKey(13)
  assert.equal(flash.urlRequests[0]?.url, 'lingo: send()')
})

test('starts the sprites of button states when they show', () => {
  // The tool's down state frames it:
  const flash = new FlashMovie(clipsSwf)
  const point = findButtonPoint(flash, 11)
  const { clip } = flash.getButtonAt(...point)
  flash.updateMouse(point, false)
  flash.updateMouse(point, true)
  const frame = flash.root.getClip('frame')
  assert.deepEqual(
    [frame.getProperty('x'), frame.getProperty('y')],
    [clip.getProperty('x') - 1, clip.getProperty('y') - 1]
  )
})

// The loader gets the URL of the movie it loads and its scale in its own URL:
function createLoader({ scale = '0.5' } = {}) {
  const item = Buffer.from(rectangleSwf).toString('base64')
  return new FlashMovie(loaderSwf, {
    variables: new URLSearchParams({
      url: `data:application/x-shockwave-flash;base64,${item}`,
      scale
    })
  })
}

// Play the loader's second frame, which loads the item:
function startLoading(flash) {
  flash.update(0)
  flash.update(1500 / flash.movie.frameRate)
}

// Play until a condition holds, while loads finish in the background:
async function playUntil(flash, isDone) {
  for (let time = 0; time < 5000 && !isDone(); time += 100) {
    flash.update(time)
    await new Promise(resolve => setTimeout(resolve, 1))
  }
  assert.ok(isDone())
}

test('takes variables from its URL', () => {
  const flash = createLoader()
  assert.equal(flash.root.getVariable('scale'), '0.5')
})

test('loads movies into clips, which are empty until they arrive', async () => {
  const flash = createLoader()
  const clip = flash.root.getClip('item/item')
  startLoading(flash)
  assert.equal(clip.getProperty('framesLoaded'), 0)
  await playUntil(flash, () => clip.getProperty('framesLoaded') > 0)
  // The clip shows the rectangle, from the rectangle's own movie:
  assert.notEqual(clip.movie, flash.movie)
  assert.deepEqual(
    [...clip.items.values()].map(({ character }) => character.type),
    ['shape']
  )
})

test('measures clips by what they show', async () => {
  const flash = createLoader()
  const clip = flash.root.getClip('item/item')
  startLoading(flash)
  await playUntil(flash, () => clip.getProperty('framesLoaded') > 0)
  assert.deepEqual(
    ['width', 'height'].map(name => clip.getProperty(name)),
    [20, 10]
  )
})

test('selects all with Command-A, also in fields without the letter', () => {
  // The scale field's font only has digits and '.', not 'a':
  const flash = createLoader({ scale: '0.75' })
  flash.updateMouse([20, 40], true)
  flash.updateMouse([20, 40], false)
  flash.typeKey('a', { commandDown: true })
  assert.equal(flash.getSelectedText(), '0.75')
})

test('stops clips that go to frames, unless they play on', () => {
  // The delete box goes to its 'false' frame and stays there, as toggle goes
  // to its frame two and plays on:
  const flash = createLoader()
  const deleteBox = flash.root.getClip('delete')
  const toggle = flash.root.getClip('toggle')
  assert.deepEqual(
    [deleteBox.frame, deleteBox.getVariable('value'), toggle.frame],
    [2, 'false', 2]
  )
  flash.update(0)
  flash.update(1500 / flash.movie.frameRate)
  assert.deepEqual(
    [deleteBox.frame, deleteBox.getVariable('value'), toggle.frame],
    [2, 'false', 3]
  )
})
