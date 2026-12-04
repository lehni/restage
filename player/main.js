import { Movie } from '../src/Movie.js'
import { Stage } from '../src/Stage.js'
import { Player } from '../src/runtime/Player.js'
import { point } from '../src/lingo/values.js'
import { readText, writeText } from '../src/bytes.js'

// Browser keys as Mac key codes, which Lingo's `the keyCode` reports:
const keyCodes = {
  'ArrowLeft': 123,
  'ArrowRight': 124,
  'ArrowDown': 125,
  'ArrowUp': 126,
  'Backspace': 51,
  'Delete': 117,
  'Enter': 36,
  'Tab': 48,
  'Escape': 53,
  ' ': 49
}
const keys = { Backspace: '\b', Enter: '\r', Tab: '\t', Escape: '\x1b' }

const response = await fetch('movie.dir')
const movie = new Movie(new Uint8Array(await response.arrayBuffer()))
const element = document.getElementById('stage')
const player = await Player.load(movie, {
  render: () => stage.render(),
  alert: text => window.alert(text),
  // Files next to the movie stay in the browser, the user's are downloaded
  // and picked, in MacRoman as Director wrote them:
  storage: localStorage,
  moviePath: new URL('.', location.href).pathname,
  saveFile: (name, text) => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([writeText(text)]))
    link.download = name
    link.click()
    URL.revokeObjectURL(link.href)
  },
  openFile: mask =>
    new Promise(resolve => {
      const input = document.createElement('input')
      input.type = 'file'
      // Only Windows masks name extensions, as in 'Text files,*.txt':
      input.accept = (mask?.match(/\*\.\w+/g) ?? [])
        .map(pattern => pattern.slice(1))
        .join(',')
      input.addEventListener('change', async () => {
        const [file] = input.files
        resolve({
          name: file.name,
          text: readText(new Uint8Array(await file.arrayBuffer()))
        })
      })
      input.addEventListener('cancel', () => resolve(null))
      input.click()
    })
})
const stage = new Stage(player, element)

// Pointer positions in stage pixels, whatever the stage is zoomed to:
const getLoc = event => {
  const { left, top, width } = element.getBoundingClientRect()
  const scale = width / movie.config.stageWidth
  return point(
    Math.round((event.clientX - left) / scale),
    Math.round((event.clientY - top) / scale)
  )
}
const getModifiers = event => ({
  shiftDown: event.shiftKey,
  commandDown: event.metaKey,
  controlDown: event.ctrlKey,
  optionDown: event.altKey
})

element.addEventListener('pointerdown', event => {
  // Capture the pointer, so a release outside the stage still arrives:
  element.setPointerCapture(event.pointerId)
  player.mouseDown(getLoc(event), getModifiers(event))
})
element.addEventListener('pointermove', event => {
  player.mouseMove(getLoc(event))
})
element.addEventListener('pointerup', event => {
  player.mouseUp(getLoc(event), getModifiers(event))
})
window.addEventListener('keydown', event => {
  const keyCode = keyCodes[event.key]
  if (keyCode !== undefined || event.key.length === 1) {
    // Leave Command shortcuts (reload, close, …) to the browser as well:
    if (!event.metaKey) {
      event.preventDefault()
    }
    player.keyDown({
      key: keys[event.key] ?? event.key,
      keyCode: keyCode ?? 0,
      ...getModifiers(event)
    })
  }
})

// Leaving the page quits the movie, which may save its files, so a page the
// browser kept and shows again starts anew:
window.addEventListener('pagehide', () => player.stop())
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    location.reload()
  }
})

player.start()
