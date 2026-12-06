import { createServer } from 'node:http'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { replaceAsset } from '../src/editMovie.js'
import { getSpriteBox } from '../src/sprites.js'
import {
  equals,
  image,
  list,
  point,
  propList,
  rect,
  rgb,
  symbol
} from '../src/lingo/values.js'
import { readMovie } from './corpus.js'

// Plain objects with generator methods stand in for compiled behaviours whose
// handlers pause:
async function loadPlayer() {
  const player = await Player.load(new Movie(readMovie('legoEps')))
  player.tick()
  const actor = {
    steps: 0,
    stepFrame() {
      this.steps++
    }
  }
  player.actorList.push(actor)
  return { player, actor }
}

test('runs the key scripts before keys go to sprites', async () => {
  const { player } = await loadPlayer()
  player.lingo.the.keyDownScript = 'add(the actorList, "down" && the key)'
  player.lingo.the.keyUpScript = 'add(the actorList, "up" && the key)'
  await player.keyDown({ key: 'a', keyCode: 0 })
  await player.keyUp({ key: 'a', keyCode: 0 })
  player.lingo.the.keyDownScript = ''
  await player.keyDown({ key: 'b', keyCode: 11 })
  assert.deepEqual(player.actorList.slice(1), ['down a', 'up a'])
})

test('holds the score while a handler waits', async () => {
  const { player, actor } = await loadPlayer()
  const waiter = {
    *wait() {
      while (player.isMouseDown) {
        yield
      }
    }
  }
  player.mouseDown(point(1, 1))
  player.callHandler(waiter, 'wait')
  player.tick()
  player.tick()
  assert.equal(actor.steps, 0)
  player.mouseUp(point(1, 1))
  player.tick()
  assert.equal(actor.steps, 0)
  player.tick()
  assert.equal(actor.steps, 1)
})

test('drains pauses it cannot wait for', async t => {
  const { player } = await loadPlayer()
  const error = t.mock.method(console, 'error', () => {})
  const waiter = {
    *wait() {
      while (true) {
        yield
      }
    },
    *spin() {
      while (true) {
        yield
      }
    }
  }
  player.callHandler(waiter, 'wait')
  player.callHandler(waiter, 'spin')
  assert.match(
    error.mock.calls[0].arguments[0],
    /^Object\.spin: Unable to pause 'spin' here\.$/
  )
})

test('holds input events while a handler waits', async () => {
  const { player } = await loadPlayer()
  // A place where the mouse hovers a sprite:
  const loc = Object.values(player.sprites)
    .filter(sprite => sprite.getMemberData())
    .map(({ rect }) => point(rect.left + 1, rect.top + 1))
    .find(loc => {
      player.mouseMove(loc)
      return player.hoveredSprite
    })
  const { channel } = player.hoveredSprite
  player.mouseMove(point(-10, -10))
  const waiter = {
    *wait() {
      while (player.isMouseDown) {
        yield
      }
    }
  }
  player.mouseDown(point(-10, -10))
  player.callHandler(waiter, 'wait')
  player.mouseMove(loc)
  assert.equal(player.hoveredSprite, null)
  player.mouseUp(loc)
  player.tick()
  player.mouseMove(loc)
  assert.equal(player.hoveredSprite?.channel, channel)
})

test('sends mouseWithin each frame to the sprite under the mouse', async () => {
  const { player } = await loadPlayer()
  // A place where the mouse hovers a sprite:
  Object.values(player.sprites)
    .filter(sprite => sprite.getMemberData())
    .find(({ rect }) => {
      player.mouseMove(point(rect.left + 1, rect.top + 1))
      return player.hoveredSprite
    })
  const hovered = player.hoveredSprite
  let count = 0
  // As Vectorama's draw eraser finds the curve under the mouse:
  hovered.scriptInstanceList.push({ mouseWithin: () => count++ })
  player.tick()
  player.tick()
  assert.equal(count, 2)
  player.mouseMove(point(-10, -10))
  player.tick()
  assert.equal(count, 2)
})

test('gives sendSprite the result of the handler', async () => {
  const { player } = await loadPlayer()
  const sprite = player.getSprite(5)
  // As Vectorama asks its windows whether they are visible:
  sprite.scriptInstanceList.push({}, { isVisible: () => false })
  const { sendSprite } = player.lingo
  assert.equal(sendSprite(sprite, symbol('isVisible')), false)
  assert.equal(sendSprite(5, symbol('isVisible')), false)
  assert.equal(sendSprite(sprite, symbol('nope')), undefined)
})

test('sends handlers to the behaviours attached before them', async () => {
  const player = await Player.load(new Movie(readMovie('history')))
  player.tick()
  const { gMailWindow } = player.lingo.globals
  const [window, mail] = gMailWindow.scriptInstanceList
  // The mail window's own show() only clears its form, its window behaviour
  // moves it onto the stage:
  mail.show(1)
  assert.ok(gMailWindow.locH < 780 && gMailWindow.locV < 540)
  // The information window has no show() of its own:
  const { gInformationWindow } = player.lingo.globals
  gInformationWindow.showInformation('Hello')
  assert.ok(gInformationWindow.locH < 780 && gInformationWindow.locV < 540)
  // The window behaviour's calls stay its own, so its form keeps its text:
  gMailWindow.setVariable('fromName', 'Georg')
  window.show(0)
  assert.equal(gMailWindow.getVariable('fromName'), 'Georg')
})

test('skips exitFrame after go', async () => {
  const { player } = await loadPlayer()
  const sprite = Object.values(player.sprites).find(
    sprite => sprite.scriptInstanceList.length
  )
  // A behaviour that sends the playhead back, as frame scripts do:
  const behavior = {
    exits: 0,
    exitFrame() {
      this.exits++
      player.goTo(1)
    }
  }
  sprite.scriptInstanceList.push(behavior)
  player.tick()
  assert.equal(behavior.exits, 1)
  player.goTo(2)
  player.tick()
  assert.equal(behavior.exits, 1)
  assert.equal(player.frame, 2)
})

test('enters the sprites of the frame it goes to at once', async () => {
  // The playground connects as it starts, here to a socket that goes nowhere:
  const player = await Player.load(new Movie(readMovie('playground')), {
    openSocket: () => ({ send() {}, close() {} })
  })
  player.tick()
  const { globals } = player.lingo
  assert.equal(globals.gBackgrounds, undefined)
  player.goTo('main')
  assert.equal(player.frame, 11)
  // The backgrounds menu keeps its sprite in a global as it begins:
  assert.equal(globals.gBackgrounds, player.getSprite(172))
})

test('takes passed events as unhandled', async () => {
  const { player } = await loadPlayer()
  const { pass } = player.lingo
  assert.equal(player.callHandler({ keyDown: () => pass }, 'keyDown'), false)
  assert.equal(player.callHandler({ keyDown: () => {} }, 'keyDown'), true)
})

test('tells the largest integer', async () => {
  const { player } = await loadPlayer()
  assert.equal(player.lingo.the.maxInteger, 2147483647)
})

test('tells the colour depth of millions of colours', async () => {
  const { player } = await loadPlayer()
  assert.equal(player.lingo.the.colorDepth, 32)
})

test('takes the stage as the active window', async () => {
  const { player } = await loadPlayer()
  const { the } = player.lingo
  assert.equal(the.activeWindow, the.stage)
})

test('finds members by name in a cast library, or member -1', async () => {
  const player = await Player.load(new Movie(readMovie('playground')))
  const { member, castLib } = player.lingo
  const { name, castLib: number } = player.movie.members.find(
    member => member.name && member.castLib === 1
  )
  assert.equal(member(name).castLibNum, number)
  assert.equal(member(name, 'items').number, -1)
  assert.equal(member(name, castLib('items')).number, -1)
  assert.equal(member('nope').number, -1)
  // Cast library numbers are not checked, as Lingo writes member(0, 0) for
  // no member:
  assert.equal(member(0, 0).type, symbol('empty'))
})

test('colours members and chunks of their text', async () => {
  // As Vectorama's messages mark the selected one:
  const player = await Player.load(new Movie(readMovie('playground')))
  await player.doLingo(
    'member("libraries text").color = rgb(0, 0, 255)\r' +
    'member("libraries text").line[2].color = rgb(0, 128, 0)'
  )
  const { text, runs } = player.lingo.member('libraries text').member
  const getColor = position =>
    runs.findLast(run => run.position <= position).color
  const start = text.indexOf('forms')
  assert.deepEqual(
    [0, start, start + 4, start + 5].map(getColor),
    [[0, 0, 255], [0, 128, 0], [0, 128, 0], [0, 0, 255]]
  )
  assert.equal(
    player.lingo.member('libraries text').color.blue,
    255
  )
})

test('colours the background of text members', async () => {
  // As Vectorama's user bar marks the user under the mouse:
  const player = await Player.load(new Movie(readMovie('playground')))
  await player.doLingo('member("libraries text").bgColor = rgb(0, 255, 0)')
  const text = player.lingo.member('libraries text')
  assert.deepEqual(text.member.bgColor, [0, 255, 0])
  assert.equal(text.bgColor.green, 255)
})

test('tells where characters of text members are', async () => {
  const player = await Player.load(new Movie(readMovie('playground')))
  const { member, charPosToLoc } = player.lingo
  const text = member('libraries text')
  const loc = text.charPosToLoc(8)
  assert.ok(loc.locV > charPosToLoc(text, 1).locV)
  assert.deepEqual(charPosToLoc(text, 8), loc)
})

test('finds members made at run time by name', async () => {
  const { player } = await loadPlayer()
  const { member } = player.lingo
  const shape = player.createObject(symbol('vectorShape'))
  shape.name = 'made'
  assert.equal(member('made'), shape)
})

test('tells the numbers of members', async () => {
  const { player } = await loadPlayer()
  const { the, member } = player.lingo
  const { name } = player.movie.members.find(({ name }) => name)
  assert.equal(the.number(member(name)), member(name).number)
  assert.equal(the.number(member('nope')), -1)
})

test('opens net pages, on the servers of the hosts it maps', async () => {
  const pages = []
  const player = await Player.load(new Movie(readMovie('legoEps')), {
    hosts: { 'www.example.org': 'http://localhost:9/' },
    openPage: (url, target) => pages.push([url, target])
  })
  const { gotoNetPage } = player.lingo
  gotoNetPage('http://www.example.org/help.html?a=1', 'help')
  gotoNetPage('history.html')
  assert.deepEqual(pages, [
    ['http://localhost:9/help.html?a=1', 'help'],
    ['history.html', undefined]
  ])
})

test('plays sounds through their channels, at the sound level', async () => {
  const sounds = []
  const player = await Player.load(new Movie(readMovie('playground')), {
    playSound: (channel, sound) => sounds.push([channel, sound.name])
  })
  assert.equal(player.lingo.the.soundLevel, 7)
  await player.doLingo('sound(1).play(member("sound delete"))')
  player.tick()
  assert.deepEqual(sounds, [[1, 'sound delete']])
})

test('plays the last sound a frame gives each channel', async () => {
  const sounds = []
  const player = await Player.load(new Movie(readMovie('playground')), {
    playSound: (channel, sound) => sounds.push([channel, sound.name])
  })
  await player.doLingo(
    'sound(1).play(member("sound login1"))\r' +
    'sound(1).play(member("sound login2"))'
  )
  assert.deepEqual(sounds, [])
  player.tick()
  player.tick()
  assert.deepEqual(sounds, [[1, 'sound login2']])
})

test('reads the parameters of the page that embeds it', async () => {
  const player = await Player.load(new Movie(readMovie('legoEps')), {
    externalParams: { sw1: '1', sw2: '' }
  })
  const { externalParamValue } = player.lingo
  assert.equal(externalParamValue('sw1'), '1')
  assert.equal(externalParamValue('SW2'), '')
  assert.equal(externalParamValue('sw3'), undefined)
})

test('runs Lingo that comes later, with the globals it declares', async () => {
  const player = await Player.load(new Movie(readMovie('legoEps')))
  await player.doLingo('global gAnswer\rgAnswer = 6 * 7')
  assert.equal(player.lingo.globals.gAnswer, 42)
})

test('reports Lingo that fails to compile', async () => {
  const { player } = await loadPlayer()
  await player.doLingo('put (')
})

// A Lego sprite on top of the stage, showing a window of Vectorama's instead:
async function loadFlashSprite(name) {
  const { swf } = new Movie(readMovie('playground')).members.find(
    member => member.name === name
  )
  const target = new Movie(readMovie('legoEps'))
  const movie = new Movie(await replaceAsset(target, 'am black 1', swf))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(5)
  sprite.setMemberData(
    movie.members.find(member => member.name === 'am black 1')
  )
  sprite.locZ = 1000
  return { player, sprite, flash: sprite.getFlash() }
}

test('presses buttons in Flash sprites', async () => {
  // The colour chooser's red swatch:
  const { player, sprite, flash } = await loadFlashSprite('color chooser')
  const { left, top, width, height } = getSpriteBox(player.movie, sprite.state)
  const [rectLeft, rectTop, rectRight, rectBottom] = flash.movie.rect
  let loc = null
  for (let y = top; y < top + height && !loc; y++) {
    for (let x = left; x < left + width && !loc; x++) {
      const button = flash.getButtonAt(
        rectLeft + (x - left) * (rectRight - rectLeft) / width,
        rectTop + (y - top) * (rectBottom - rectTop) / height
      )
      loc = button?.item.id === 9 ? point(x, y) : null
    }
  }
  assert.ok(loc)
  player.mouseMove(loc)
  player.mouseDown(loc)
  player.mouseUp(loc)
  const picker = flash.root.getClip('picker')
  assert.deepEqual(
    ['r', 'g', 'b'].map(name => picker.getVariable(name)),
    ['255', '0', '0']
  )
})

test('types into the focused fields of Flash sprites', async () => {
  const { player, sprite, flash } = await loadFlashSprite('message window')
  // The message field, at (50, 40) in the movie's pixels:
  const { left, top, width, height } = getSpriteBox(player.movie, sprite.state)
  const [rectLeft, rectTop, rectRight, rectBottom] = flash.movie.rect
  const loc = point(
    left + (50 - rectLeft) * width / (rectRight - rectLeft),
    top + (40 - rectTop) * height / (rectBottom - rectTop)
  )
  player.mouseMove(loc)
  player.mouseDown(loc)
  player.mouseUp(loc)
  for (const key of 'hi') {
    await player.keyDown({ key, keyCode: 0 })
  }
  // Enter sends the message, and buttons keep their keys from fields:
  await player.keyDown({ key: '\r', keyCode: 36 })
  assert.equal(flash.root.getVariable('message'), 'hi')
  assert.match(flash.urlRequests[0]?.url ?? '', /gMessageWindow\.send\(\)/)
})

test('sends keys to the buttons of Flash sprites', async () => {
  // Enter sends the message window's message:
  const { player, flash } = await loadFlashSprite('message window')
  player.keyDown({ key: '\r', keyCode: 36 })
  assert.match(flash.urlRequests[0]?.url ?? '', /gMessageWindow\.send\(\)/)
})

test('gets and posts text, with properties as form fields', async () => {
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', data => (body += data))
    request.on('end', () =>
      response.end(`${request.method} ${request.url} ${body}`)
    )
  })
  await new Promise(resolve => server.listen(0, resolve))
  const url = `http://localhost:${server.address().port}/servlet`
  try {
    const player = await Player.load(new Movie(readMovie('legoEps')))
    const { getNetText, postNetText, netDone, netTextResult } = player.lingo
    // Lingo may encode spaces as pluses itself, which stay as they are:
    const get = getNetText(
      url,
      propList(['action', 'get'], ['date', '2001-01-01+12:00'])
    )
    const post = postNetText(url, propList(['message', 'a b+c']))
    while (!netDone(get) || !netDone(post)) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(
      netTextResult(get),
      'GET /servlet?action=get&date=2001-01-01+12%3A00 '
    )
    assert.equal(netTextResult(post), 'POST /servlet message=a+b+c')
  } finally {
    server.close()
  }
})

test('calls handlers on objects that have them', async () => {
  const player = await Player.load(new Movie(readMovie('legoEps')))
  const { call } = player.lingo
  const results = []
  const connection = { done: (...args) => results.push(args) }
  call(symbol('done'), connection, 'ok', 0)
  // Lists call each of their objects, and objects without it do nothing:
  call(symbol('done'), list(connection, {}), 'twice')
  assert.deepEqual(results, [['ok', 0], ['twice']])
})

test('draws the stage into an image when Lingo reads it', async () => {
  // Node can't draw the stage, so a red picture stands in for the browser's:
  const captureStage = () => ({
    width: 2,
    height: 2,
    rgba: new Uint8ClampedArray(Array(4).fill([255, 0, 0, 255]).flat())
  })
  const player = await Player.load(new Movie(readMovie('legoEps')), {
    captureStage
  })
  const { the } = player.lingo
  assert.ok(equals(the.activeWindow.image.getPixel(1, 1), rgb(255, 0, 0)))
  const picture = image(4, 4, 32)
  picture.copyPixels(the.stage.image, rect(0, 0, 4, 4), rect(0, 0, 2, 2))
  assert.ok(equals(picture.getPixel(3, 3), rgb(255, 0, 0)))
})
