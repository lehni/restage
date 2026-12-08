import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { FlashMovie } from '../src/runtime/FlashMovie.js'
import { readFileSync } from 'node:fs'
import {
  fontwatch,
  libraryEditor,
  libraryItem,
  readMovie
} from './corpus.js'

const playground = new Movie(readMovie('playground'))

function createFlash(name) {
  return new FlashMovie(
    playground.members.find(member => member.name === name).swf
  )
}

test('places the first frame', () => {
  const { root } = createFlash('console')
  assert.equal(root.frame, 1)
  assert.deepEqual(
    [...root.items.values()].map(({ character }) => character.type),
    ['editText']
  )
})

test('plays nested clips on their own timelines', () => {
  const flash = createFlash('color chooser')
  const clips = [...flash.root.items.values()].filter(({ clip }) => clip)
  assert.ok(clips.length > 0)
  for (const { clip } of clips) {
    assert.equal(clip.frame, 1)
    assert.equal(clip.parent, flash.root)
  }
})

test('keeps variables on clips, by path', () => {
  const flash = createFlash('color chooser')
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
  const { root } = createFlash('color chooser')
  root.setVariable('xScale', 0.5)
  assert.equal(root.getVariable('xscale'), 0.5)
})

test('replays the display list when going back', () => {
  const flash = createFlash('console')
  const { root } = flash
  root.enterFrame(root.frameCount)
  root.enterFrame(1)
  assert.equal(root.items.size, 1)
})

test('places items anew when going back, as their first frame has them', () => {
  const { root } = createFlash('draw window')
  const width = root.getClip('width')
  // The width menu's arrows turn white while it's open, and black again when
  // it goes back to its first frame to close:
  const getArrowColors = () =>
    [...width.items.values()]
      .filter(({ id }) => id === 20)
      .map(({ colorTransform }) => colorTransform)
  const colors = getArrowColors()
  width.enterFrame(4)
  assert.notDeepEqual(getArrowColors(), colors)
  width.enterFrame(1)
  assert.deepEqual(getArrowColors(), colors)
})

test('keeps the transform of the depth when a move replaces its character', () => {
  // The font menu's display shows each font as its own text, moved in place:
  const flash = createFlash('text window')
  const display = flash.root.getClip('font/disp')
  const { matrix } = display.items.get(1)
  display.goToFrame(2)
  assert.equal(display.items.get(1).id, 8)
  assert.deepEqual(display.items.get(1).matrix, matrix)
})

test('keeps clips and what scripts did to them when going back', () => {
  const flash = createFlash('color chooser')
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
  const flash = createFlash('message window')
  // The message field, placed at (13.4, 27):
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
  const flash = createFlash('message window')
  flash.updateMouse([50, 40], true)
  flash.updateMouse([50, 40], false)
  // Its font has no capitals, which type as small letters, and no 'ß':
  for (const key of 'Grüße!') {
    flash.typeKey(key)
  }
  assert.equal(flash.root.getVariable('message'), 'grüe!')
})

test('edits its focused field at the caret and the selection', () => {
  const flash = createFlash('message window')
  const { root } = flash
  const type = (keys, modifiers) => {
    for (const key of keys) {
      flash.typeKey(key, modifiers)
    }
  }
  root.setVariable('message', 'hello')
  // A click at the field's left edge puts the caret before the text:
  flash.updateMouse([15, 40], true)
  flash.updateMouse([15, 40], false)
  type('x')
  assert.equal(root.getVariable('message'), 'xhello')
  // A drag to its right selects all of it:
  flash.updateMouse([15, 40], true)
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
  const history = new Movie(readMovie('history'))
  const flash = new FlashMovie(
    history.members.find(member => member.name === 'date input').swf
  )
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
  // Vectorama's text items mask their text, which fills 48 pixels across:
  const flash = createFlash('-3')
  assert.equal(flash.root.items.get(1).clipDepth, 3)
  assert.equal(flash.hitTest(20, 10), true)
  assert.equal(flash.hitTest(100, 100), false)
})

test('goes to frames and labels, playing or stopped', () => {
  const flash = createFlash('console')
  flash.stop()
  flash.goToFrame(3)
  flash.update(0)
  flash.update(1000)
  assert.equal(flash.root.frame, 3)
  flash.play()
  flash.update(1000 + 1000 / flash.movie.frameRate)
  assert.equal(flash.root.frame, 4)
  // Labels name frames in clips:
  const chooser = createFlash('color chooser')
  const { clip } = [...chooser.root.items.values()].find(
    ({ clip }) =>
      clip?.timeline.frames.some(({ label }) => label === 'setColor')
  )
  clip.goToFrame('setColor')
  assert.equal(clip.timeline.frames[clip.frame - 1].label, 'setColor')
})

test('counts changes, to draw them again', () => {
  const flash = createFlash('console')
  const { version } = flash
  flash.root.setVariable('text', 'hello')
  assert.ok(flash.version > version)
})

test('sets properties of named clips', () => {
  const flash = createFlash('color chooser')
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
  // Casino Fontwatch places its cells on its second frame. Their next frames
  // show them without their buttons, which only the corners keep:
  const flash = new FlashMovie(new Uint8Array(readFileSync(fontwatch)))
  flash.update(0)
  flash.update(1000)
  // The ten cells and the button beside them:
  assert.equal(flash.root.getButtons().length, 11)
})

test('runs the actions of the frames it shows', () => {
  const flash = createFlash('console')
  flash.goToFrame(2)
  flash.root.setVariable('text', 'hello')
  flash.goToFrame(1)
  assert.equal(flash.root.getVariable('output'), 'hello')
  // Frame 3 shows the cursor, frame 5 loops back to 1:
  flash.goToFrame(3)
  assert.equal(flash.root.getVariable('output'), 'hello¯')
  flash.goToFrame(5)
  assert.equal(flash.root.frame, 1)
})

test(`doesn't run the actions of frames again when staying on them`, () => {
  const flash = createFlash('console')
  flash.root.setVariable('output', 'hello')
  flash.goToFrame(1)
  assert.equal(flash.root.getVariable('output'), 'hello')
})

test('calls frames of named clips and sends getURL() on', () => {
  const flash = createFlash('color chooser')
  flash.update(0)
  for (let time = 0; time < 1000; time += 50) {
    flash.update(time)
  }
  assert.ok(flash.urlRequests.length > 0)
  assert.match(flash.urlRequests[0].url, /^lingo: global gColorChooser/)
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
  // The font menu sends frame 1 to its item under the mouse, which is none
  // outside the menu. Flash skips that, so the menu doesn't loop:
  const flash = createFlash('text window')
  flash.update(0)
  flash.updateMouse([60, 40], true)
  for (let time = 0; time < 500; time += 50) {
    flash.update(time)
  }
  const font = flash.root.getClip('font')
  assert.equal(font.frame, 3)
  assert.equal(font.getVariable('i'), 0)
})

test('runs button actions on release', () => {
  // The colour chooser's red swatch:
  const flash = createFlash('color chooser')
  const point = findButtonPoint(flash, 9)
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
  const flash = createFlash('color chooser')
  const point = findButtonPoint(flash, 9)
  const { item } = flash.getButtonAt(...point)
  assert.equal(item.buttonState, 'up')
  flash.updateMouse(point, false)
  assert.equal(item.buttonState, 'over')
  flash.updateMouse(point, true)
  assert.equal(item.buttonState, 'down')
  flash.updateMouse(null, false)
  assert.equal(item.buttonState, 'up')
})

test('drags clips while their button is pressed', () => {
  // The colour chooser's field drags its mouse position clip:
  const flash = createFlash('color chooser')
  const [x, y] = findButtonPoint(flash, 26)
  const dragged = flash.getButtonAt(x, y).clip.getClip('../mousepos')
  flash.updateMouse([x, y], false)
  flash.updateMouse([x, y], true)
  flash.updateMouse([x + 5, y + 3], true)
  assert.deepEqual(dragged.item.matrix.slice(4), dragged.parent.getMouse())
})

test('runs the actions of buttons for their keys', () => {
  // Enter sends the message window's message:
  const flash = createFlash('message window')
  flash.pressKey(13)
  assert.match(flash.urlRequests[0]?.url ?? '', /gMessageWindow\.send\(\)/)
})

test('starts the sprites of button states when they show', () => {
  // The draw window frames the pressed tool:
  const flash = createFlash('draw window')
  const point = findButtonPoint(flash, 9)
  const { clip } = flash.getButtonAt(...point)
  flash.updateMouse(point, false)
  flash.updateMouse(point, true)
  const frame = flash.root.getClip('frame')
  assert.deepEqual(
    [frame.getProperty('x'), frame.getProperty('y')],
    [clip.getProperty('x') - 1, clip.getProperty('y') - 1]
  )
})

// The library editor gets the item's URL and settings in its own URL, and loads
// the item into its clip 'item/item':
function createEditor({ scale = '0.5' } = {}) {
  const item = readFileSync(libraryItem).toString('base64')
  return new FlashMovie(new Uint8Array(readFileSync(libraryEditor)), {
    variables: new URLSearchParams({
      url: `data:application/x-shockwave-flash;base64,${item}`,
      position: '2',
      scale,
      regH: '133',
      regV: '146',
      colored: 'true',
      published: 'false'
    })
  })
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
  const flash = createEditor()
  assert.deepEqual(
    [flash.root.getVariable('scale'), flash.root.getVariable('regH')],
    ['0.5', '133']
  )
})

test('loads movies into clips, which are empty until they arrive', async () => {
  const flash = createEditor()
  const clip = flash.root.getClip('item/item')
  assert.equal(clip.getProperty('framesLoaded'), 0)
  await playUntil(flash, () => clip.getProperty('framesLoaded') > 0)
  // The clip shows the item's drawing, from the item's own movie:
  assert.notEqual(clip.movie, flash.movie)
  const [{ clip: drawing }] = clip.items.values()
  assert.equal(drawing.movie, clip.movie)
})

test('measures clips by what they show', async () => {
  const flash = createEditor()
  const clip = flash.root.getClip('item/item')
  await playUntil(flash, () => clip.getProperty('framesLoaded') > 0)
  // The item is 266.7 × 292.95 pixels, as its file's rect says:
  assert.deepEqual(
    ['width', 'height'].map(name => Math.round(clip.getProperty(name))),
    [267, 293]
  )
  // The editor fits it into its 200 pixels and scales it by the item's scale:
  await playUntil(
    flash,
    () => flash.root.getVariable('initScale') !== undefined
  )
  const scale = 200 / 292.95 * 0.5 * 100
  assert.ok(
    Math.abs(flash.root.getClip('item').getProperty('scaleX') - scale) < 0.5
  )
})

test('selects all with Command-A, also in fields without the letter', async () => {
  // The scale field's font only has digits and a few letters, not 'a':
  const flash = createEditor({ scale: '0.75' })
  await playUntil(flash, () => flash.getFieldAt(50, 215))
  flash.updateMouse([50, 215], true)
  flash.updateMouse([50, 215], false)
  flash.typeKey('a', { commandDown: true })
  assert.equal(flash.getSelectedText(), '0.75')
})

test('stops clips that go to frames, unless they play on', async () => {
  // The editor's delete box goes to its 'false' frame and stays there:
  const flash = createEditor()
  const getClip = () => flash.root.getClip('delete')
  await playUntil(flash, () => getClip()?.getVariable('value') === 'false')
  const clip = getClip()
  const { frame } = clip
  for (let i = 1; i <= 20; i++) {
    flash.update(10000 + i * 1000 / flash.movie.frameRate)
  }
  assert.deepEqual([clip.frame, clip.getVariable('value')], [frame, 'false'])
})
