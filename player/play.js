import { Movie } from '../src/Movie.js'
import { FlashStage, Stage } from '../src/Stage.js'
import { FlashMovie } from '../src/runtime/FlashMovie.js'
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

// Sounds play through Web Audio, each channel one at a time. Browsers start
// audio once the user first presses something, see `listen()`. Sounds from
// before then would all play at once, so they pass unheard:
const audio = new AudioContext()
const soundSources = new Map()
const audioBuffers = new WeakMap()

// Play a Director movie in an element, at its zoom, with the servers of the
// hosts it names and the parameters of the page that embeds it:
export async function playMovie(
  element,
  url,
  { zoom = 1, hosts = {}, externalParams = {} } = {}
) {
  const response = await fetch(url)
  const movie = new Movie(new Uint8Array(await response.arrayBuffer()))
  const player = await Player.load(movie, {
    render: () => stage.render(),
    captureStage: () => stage.capture(),
    alert: text => window.alert(text),
    // Files next to the movie stay in the browser, the user's are downloaded
    // and picked, in MacRoman as Director wrote them:
    storage: localStorage,
    moviePath: new URL('.', new URL(url, location.href)).pathname,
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
      }),
    hosts,
    openPage,
    playSound: async (channel, sound) => {
      if (audio.state === 'running') {
        const source = audio.createBufferSource()
        source.buffer = await getAudioBuffer(sound)
        source.connect(audio.destination)
        soundSources.get(channel)?.stop()
        soundSources.set(channel, source)
        source.start()
      }
    },
    externalParams
  })
  const stage = new Stage(player, element, { zoom })
  const { stageWidth } = movie.config
  listen(element, stageWidth, {
    pointerDown: (loc, event) => player.mouseDown(loc, getModifiers(event)),
    pointerMove: loc => player.mouseMove(loc),
    pointerUp: (loc, event) => player.mouseUp(loc, getModifiers(event)),
    keyDown: key => player.keyDown(key),
    keyUp: key => player.keyUp(key)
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
  return player
}

// Play a Flash movie in an element, as the Flash plugin did, with the variables
// in its URL. Its getURL() calls open pages, its FSCommands go to a page that
// has no handlers:
export async function playFlash(element, url, { zoom = 1 } = {}) {
  const response = await fetch(url)
  const flash = new FlashMovie(new Uint8Array(await response.arrayBuffer()), {
    variables: new URL(url, location.href).searchParams
  })
  const stage = new FlashStage(flash, element, { zoom })
  const [left, top, right] = flash.movie.rect
  const getPoint = ({ locH, locV }) => [locH + left, locV + top]
  listen(element, right - left, {
    pointerDown: loc => flash.updateMouse(getPoint(loc), true),
    pointerMove: loc => flash.updateMouse(getPoint(loc), flash.isMouseDown),
    pointerUp: loc => flash.updateMouse(getPoint(loc), false),
    keyDown: ({ key }) => {
      const isPressed = key.length === 1 && flash.pressKey(key.charCodeAt(0))
      if (flash.focusedField && !isPressed) {
        flash.typeKey(key)
      }
    },
    keyUp: () => {}
  })
  const step = time => {
    requestAnimationFrame(step)
    flash.update(time)
    for (const { url, window } of flash.urlRequests.splice(0)) {
      if (!url.startsWith('FSCommand:')) {
        openPage(url, window)
      }
    }
    stage.render()
  }
  requestAnimationFrame(step)
  return flash
}

// Pages open in their window, or in the player's, which runs `javascript:`
// URLs as the plugins' pages did:
function openPage(url, target) {
  if (target) {
    window.open(url, target)
  } else {
    location.assign(url)
  }
}

// Follow the pointer over an element, in the movie's pixels whatever it's
// zoomed to, and the keys while it has the focus, which it takes when it's
// pressed. Either starts the page's audio:
function listen(element, width, handlers) {
  const getLoc = event => {
    const { left, top, width: elementWidth } = element.getBoundingClientRect()
    const scale = elementWidth / width
    return point(
      Math.round((event.clientX - left) / scale),
      Math.round((event.clientY - top) / scale)
    )
  }
  element.tabIndex = 0
  element.style.outline = 'none'
  element.addEventListener('pointerdown', event => {
    audio.resume()
    element.focus()
    // Capture the pointer, so a release outside the element still arrives:
    element.setPointerCapture(event.pointerId)
    handlers.pointerDown(getLoc(event), event)
  })
  element.addEventListener('pointermove', event => {
    handlers.pointerMove(getLoc(event), event)
  })
  element.addEventListener('pointerup', event => {
    handlers.pointerUp(getLoc(event), event)
  })
  // Keys go down and up, as Director's key events and key scripts see them:
  for (const type of ['keydown', 'keyup']) {
    element.addEventListener(type, event => {
      audio.resume()
      const keyCode = keyCodes[event.key]
      // Leave Command shortcuts (reload, select all, …) to the browser, so
      // they don't type into the movie's fields:
      if (
        !event.metaKey &&
        (keyCode !== undefined || event.key.length === 1)
      ) {
        event.preventDefault()
        const key = {
          key: keys[event.key] ?? event.key,
          keyCode: keyCode ?? 0,
          ...getModifiers(event)
        }
        if (type === 'keydown') {
          handlers.keyDown(key)
        } else {
          handlers.keyUp(key)
        }
      }
    })
  }
}

function getModifiers(event) {
  return {
    shiftDown: event.shiftKey,
    commandDown: event.metaKey,
    controlDown: event.ctrlKey,
    optionDown: event.altKey
  }
}

// Each sound converts once, MP3s through the browser's decoder:
function getAudioBuffer(sound) {
  if (!audioBuffers.has(sound)) {
    const { sampleRate, samples, mp3 } = sound
    if (mp3) {
      audioBuffers.set(sound, audio.decodeAudioData(mp3.slice().buffer))
    } else {
      const buffer = audio.createBuffer(
        samples.length,
        samples[0].length,
        sampleRate
      )
      samples.forEach((data, index) => buffer.copyToChannel(data, index))
      audioBuffers.set(sound, buffer)
    }
  }
  return audioBuffers.get(sound)
}
