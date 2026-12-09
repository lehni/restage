import { createServer } from 'node:http'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { getSpriteBox } from '../src/sprites.js'
import {
  equals,
  ilk,
  image,
  list,
  point,
  propList,
  rect,
  rgb,
  string,
  symbol
} from '../src/lingo/values.js'
import { readMovie } from './corpus.js'
import { loadForm, readTestMovie } from './helpers/movies.js'
import { decodeGif } from './helpers/gif.js'

// Plain objects with generator methods stand in for compiled behaviours whose
// handlers pause:
async function loadPlayer() {
  const player = await Player.load(new Movie(readTestMovie('player')))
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

test('gives sendAllSprites the first answer of a sprite', async () => {
  const { player } = await loadPlayer()
  // As the dropdown list answers with its selection:
  player.getSprite(5).scriptInstanceList.push({ getSelection: () => undefined })
  player.getSprite(6).scriptInstanceList.push({ getSelection: () => 'office' })
  const { sendAllSprites } = player.lingo
  assert.equal(sendAllSprites(symbol('getSelection')), 'office')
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

// Measured in Director 8.5: calls on behaviours reach all the behaviours of
// their sprite in handlers that calls to the sprite run, before or after
// them, as Vectorama's windows show themselves through their window behaviour.
// Elsewhere, they only reach the behaviour itself:
test('sends calls on behaviours to their sprite in its handlers', async t => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const { globals } = player.lingo
  const window = player.getSprite(11)
  const getShown = async source => {
    window.loc = point(1000, 1000)
    globals.gShown = 0
    await player.doLingo(`global gMail, gInfo\r${source}`)
    return [globals.gShown, window.loc]
  }
  // The mail behaviour's writeMail() calls me.show(1), which sprite 11's
  // window behaviour has too:
  await player.doLingo(
    'global gMail\rgMail = new(script "mail")\r' +
    'sprite(11).scriptInstanceList.add(gMail)'
  )
  assert.deepEqual(await getShown('sprite(11).writeMail()'), [
    1,
    point(100, 100)
  ])
  assert.deepEqual(await getShown('gMail.writeMail()'), [1, point(1000, 1000)])
  await player.doLingo(
    'global gMail\r' +
    'sprite(11).scriptInstanceList = [gMail, sprite(11).scriptInstanceList[1]]'
  )
  assert.deepEqual(await getShown('sprite(11).writeMail()'), [
    1,
    point(100, 100)
  ])
  // The info behaviour has no show() of its own, which fails on its own:
  await player.doLingo(
    'global gInfo\rgInfo = new(script "info")\r' +
    'sprite(11).scriptInstanceList = [sprite(11).scriptInstanceList[2], gInfo]'
  )
  assert.deepEqual(
    await getShown('sprite(11).showInformation()'),
    [0, point(100, 100)]
  )
  const error = t.mock.method(console, 'error', () => {})
  assert.deepEqual(
    await getShown('gInfo.showInformation()'),
    [0, point(1000, 1000)]
  )
  assert.equal(error.mock.callCount(), 1)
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
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const { globals } = player.lingo
  assert.equal(globals.gEntered, undefined)
  player.goTo('main')
  assert.equal(player.frame, 8)
  // The sprite that begins there keeps itself in a global:
  assert.equal(globals.gEntered, player.getSprite(10))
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
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo(
    'member("lines").color = rgb(0, 0, 255)\r' +
    'member("lines").line[2].color = rgb(0, 128, 0)'
  )
  const { text, runs } = player.lingo.member('lines').member
  const getColor = position =>
    runs.findLast(run => run.position <= position).color
  const start = text.indexOf('forms')
  assert.deepEqual(
    [0, start, start + 4, start + 5].map(getColor),
    [[0, 0, 255], [0, 128, 0], [0, 128, 0], [0, 0, 255]]
  )
  assert.equal(player.lingo.member('lines').color.blue, 255)
})

test('tells the date and time in the formats of a Mac in the US', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo(
    'global gTimes\r' +
    'gTimes = [the time, the short time, the abbr time, the long time, ' +
    'the date, the short date, the abbrev date, the long date]'
  )
  const patterns = [
    /^\d{1,2}:\d\d [AP]M$/,
    /^\d{1,2}:\d\d [AP]M$/,
    /^\d{1,2}:\d\d [AP]M$/,
    /^\d{1,2}:\d\d:\d\d [AP]M$/,
    /^\d{1,2}\/\d{1,2}\/\d\d$/,
    /^\d{1,2}\/\d{1,2}\/\d\d$/,
    /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{4}$/,
    /^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}, \d{4}$/
  ]
  const times = [...player.lingo.globals.gTimes]
  times.forEach((time, index) => assert.match(time, patterns[index]))
})

test('lets movies emulate a multi-button mouse', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo('the emulateMultiButtonMouse = true')
  assert.equal(player.lingo.the.emulateMultiButtonMouse, true)
})

test('makes dates apart from telling the date', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo('global gDate\rgDate = date(2006, 3, 31)')
  assert.equal(player.lingo.globals.gDate.year, 2006)
})

test('names the movie and tells its tempo', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')), {
    movieName: 'player.dir'
  })
  const { the } = player.lingo
  assert.equal(the.movieName, 'player.dir')
  // Without a tempo in the score, the movie plays at its own:
  assert.equal(the.frameTempo, 30)
})

test('tells movies they run on a Mac, not on Windows', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  // Movies tell Windows by its machine type, 256:
  assert.equal(player.lingo.the.machineType, 406)
  assert.equal(player.lingo.the.platform, 'Macintosh,PowerPC')
})

test('titles the stage', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  assert.equal(player.lingo.the.stage.title, '')
  await player.doLingo('(the activeWindow).title = "Vectorama"')
  assert.equal(player.lingo.the.stage.title, 'Vectorama')
})

test('aborts the handlers that call abort', async t => {
  const { player } = await loadPlayer()
  // The player logs the errors of handlers, which abort isn't:
  const error = t.mock.method(console, 'error', () => {})
  await player.doLingo('global gMarks\rgMarks = ["a"]\rabort\rgMarks.add("b")')
  assert.ok(equals(player.lingo.globals.gMarks, list('a')))
  assert.equal(error.mock.callCount(), 0)
})

test('stops the movie and its handler on halt', async () => {
  // The movie's stopMovie sets gStopped:
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo('global gMarks\rgMarks = ["a"]\rhalt\rgMarks.add("b")')
  assert.ok(equals(player.lingo.globals.gMarks, list('a')))
  assert.equal(player.lingo.globals.gStopped, 1)
})

test('plays frames until play done returns to where play was', async () => {
  const { player } = await loadPlayer()
  // Director ends the handlers that call play, until play done:
  await player.doLingo(
    'global gMarks\rgMarks = ["a"]\rplay frame 3\rgMarks.add("b")'
  )
  assert.equal(player.frame, 3)
  assert.ok(equals(player.lingo.globals.gMarks, list('a')))
  player.tick()
  await player.doLingo('play done')
  assert.equal(player.frame, 1)
})

test('aborts net operations by their id and their URL', async () => {
  // A server that never answers keeps the fetches going:
  const server = createServer(() => {})
  await new Promise(resolve => server.listen(0, resolve))
  const url = `http://localhost:${server.address().port}/`
  try {
    const player = await Player.load(new Movie(readTestMovie('player')))
    const { getNetText, netAbort, netDone, netError } = player.lingo
    const id = getNetText(url)
    netAbort(id)
    assert.equal(netDone(id), true)
    assert.equal(netError(id), 'OK')
    const other = getNetText(url + 'other')
    netAbort(url + 'other')
    assert.equal(netDone(other), true)
    assert.equal(netError(other), 4242)
    // The aborted fetches keep what netAbort() gave them:
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(netError(id), 'OK')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('colours the background of text members', async () => {
  // As Vectorama's user bar marks the user under the mouse:
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo('member("lines").bgColor = rgb(0, 255, 0)')
  const text = player.lingo.member('lines')
  assert.deepEqual(text.member.bgColor, [0, 255, 0])
  assert.equal(text.bgColor.green, 255)
})

test('tells where characters of text members are', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { member, charPosToLoc } = player.lingo
  const text = member('lines')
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

test('calls the properties of the as functions', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { lingo } = player
  // The stage's window on the screen, where the movie was saved:
  assert.deepEqual(
    [lingo.stageLeft(), lingo.stageTop(), lingo.stageRight()],
    [89, 50, 409]
  )
  assert.equal(lingo.stageBottom(), lingo.the.stageBottom)
  assert.equal(lingo.mouseDown(), false)
  assert.equal(lingo.maxInteger(), 2 ** 31 - 1)
  const { seconds } = lingo.systemDate()
  assert.ok(seconds >= 0 && seconds < 24 * 60 * 60)
  lingo.the.randomSeed = 42
  assert.equal(lingo.the.randomSeed, 42)
})

test('prints script objects as offspring of their script', async () => {
  // Scripts find their objects among the actors by their script. The movie's
  // last parent script only keeps what it's given:
  const movie = new Movie(readTestMovie('player'))
  const { name } = movie.members.findLast(
    member => member.scriptType === 'parent'
  )
  const { lingo } = await Player.load(movie)
  const object = lingo.newObject(lingo.script(name))
  assert.match(string(object), new RegExp(`^<offspring "${name}"`))
})

test('makes bitmap members from Lingo', async () => {
  const { player } = await loadPlayer()
  const bitmap = player.createObject(symbol('bitmap'))
  bitmap.image = image(4, 2, 32)
  bitmap.centerRegPoint = false
  assert.equal(bitmap.type, symbol('bitmap'))
  assert.deepEqual([bitmap.width, bitmap.height], [4, 2])
  assert.deepEqual(bitmap.regPoint, point(2, 1))
  bitmap.image.fill(rect(0, 0, 1, 1), rgb(0, 0, 0))
  assert.ok(equals(bitmap.image.getPixel(0, 0), rgb(0, 0, 0)))
})

test('exports bitmaps as GIFs with DirectXport', async () => {
  const saved = []
  const player = await Player.load(new Movie(readTestMovie('player')), {
    saveFile: (name, bytes) => saved.push([name, bytes])
  })
  const bitmap = player.createObject(symbol('bitmap'))
  bitmap.name = 'export'
  bitmap.image = image(2, 1, 32)
  bitmap.image.fill(rect(0, 0, 1, 1), rgb(0, 0, 0))
  const { dxRegister, dXport } = player.lingo
  dxRegister(104950468)
  dXport('export', 'C:\\Fever\\export\\3.gif')
  const [[name, bytes]] = saved
  assert.equal(name, '3.gif')
  const gif = decodeGif(bytes)
  assert.deepEqual([...gif.palette], [0, 0, 0, 255, 255, 255])
  assert.deepEqual(gif.indexes, [0, 1])
})

test('swaps the score with film loops', async () => {
  const { player } = await loadPlayer()
  const { the } = player.lingo
  const loop = player.createObject(symbol('filmLoop'))
  const empty = loop.media
  assert.equal(ilk(empty), symbol('media'))
  // Film loops take the stage's size with the score:
  the.stage.rect = rect(100, 100, 300, 250)
  loop.media = the.score
  assert.deepEqual(loop.rect, rect(0, 0, 200, 150))
  // The score's sprites leave with it:
  assert.equal(player.lingo.sprite(8).scriptInstanceList.count, 1)
  the.score = empty
  assert.equal(the.lastFrame, 0)
  assert.equal(player.lingo.sprite(8).scriptInstanceList.count, 0)
  the.score = loop.media
  assert.equal(the.lastFrame, 10)
  player.lingo.go(5)
  assert.equal(the.frame, 5)
})

test('ends and begins the sprites of replaced scores at once', async () => {
  // The behaviour of sprite 8 adds its events to gEvents:
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { the, globals, go } = player.lingo
  globals.gEvents = list()
  player.tick()
  const getEvents = () => globals.gEvents.splice(0).map(event => [...event])
  assert.deepEqual(getEvents(), [['begin', 8, 1]])
  // The frame reads 0 between the scores:
  const saved = the.score
  go(3)
  the.score = saved
  assert.deepEqual(getEvents(), [['end', 8, 0], ['begin', 8, 3]])
  the.score = player.createObject(symbol('filmLoop')).media
  assert.deepEqual(getEvents(), [['end', 8, 0]])
  assert.equal(the.frame, 3)
})

test('makes members of types in any case', async () => {
  const { player } = await loadPlayer()
  const loop = player.createObject(symbol('filmloop'))
  assert.equal(loop.type, symbol('filmLoop'))
})

test('records sprites into the score', async () => {
  const { player } = await loadPlayer()
  const { the, sprite, go, beginRecording, endRecording } = player.lingo
  the.score = player.createObject(symbol('filmLoop')).media
  const shape = player.createObject(symbol('vectorShape'))
  beginRecording()
  go(1)
  sprite(5).member = shape
  sprite(5).loc = point(50, 60)
  sprite(5).ink = 36
  endRecording()
  assert.equal(the.lastFrame, 1)
  assert.equal(sprite(5).puppet, false)
  // The playhead moves on, past the score's end, where the channel is empty:
  assert.equal(the.frame, 2)
  assert.equal(sprite(5).member.type, symbol('empty'))
  go(1)
  assert.equal(sprite(5).member, shape)
  // The recorded score plays its sprites, also as a film loop's media:
  const loop = player.createObject(symbol('filmLoop'))
  loop.media = the.score
  the.score = loop.media
  go(1)
  assert.equal(sprite(5).member, shape)
  assert.deepEqual(sprite(5).loc, point(50, 60))
  assert.equal(sprite(5).ink, 36)
})

test('gives empty sprites the empty member', async () => {
  const { player } = await loadPlayer()
  const { sprite, member } = player.lingo
  const empty = sprite(14).member
  assert.equal(string(empty), '(member 0 of castLib 0)')
  assert.equal(empty.type, symbol('empty'))
  assert.equal(empty.number, 0)
  assert.equal(empty.name, '')
  assert.equal(sprite(14).castLibNum, 0)
  assert.ok(equals(empty, member(0)))
  assert.equal(string(member('nope')), '(member -1 of castLib 1)')
  assert.equal(string(member(1)), '(member 1 of castLib 1)')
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
  const player = await Player.load(new Movie(readTestMovie('player')), {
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
  const player = await Player.load(new Movie(readTestMovie('player')), {
    playSound: (channel, sound) => sounds.push([channel, sound.name])
  })
  assert.equal(player.lingo.the.soundLevel, 7)
  await player.doLingo('sound(1).play(member("sound1"))')
  player.tick()
  assert.deepEqual(sounds, [[1, 'sound1']])
})

test('skips behaviours whose script was deleted', async () => {
  // Sprite 9's behaviour was erased, and its slot holds a shape now:
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  assert.equal(player.getSprite(9).scriptInstanceList.length, 0)
})

test('checks checkboxes before their sprites hear the click', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const click = () => {
    const { left, top } = player.getSprite(4).rect
    const loc = point(left + 4, top + 4)
    player.mouseMove(loc)
    player.mouseDown(loc)
    player.mouseUp(loc)
  }
  // The sprite's script keeps the checkbox's state in a global:
  const { globals } = player.lingo
  const getTrueGlobals = () =>
    Object.keys(globals).filter(key => globals[key] === true)
  const before = getTrueGlobals()
  click()
  assert.equal(player.lingo.member('check').hilite, true)
  assert.equal(getTrueGlobals().length, before.length + 1)
  click()
  assert.deepEqual(getTrueGlobals(), before)
})

// Measured in Director 8.5: fields' rects hold all their text, which their
// sprites show for #adjust, or else the box Lingo gives them. Their border of
// 1 frames their margin of 2, of which only half is above and below:
test('sizes fields and their sprites by their box type', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const field = player.lingo.member('list')
  const sprite = player.getSprite(3)
  const { lineHeight } = field
  const getHeights = () => [field.rect.height, sprite.rect.height]
  assert.deepEqual(getHeights(), [3 * lineHeight, 3 * lineHeight + 4])
  field.rect = rect(0, 0, 200, 13)
  assert.deepEqual(getHeights(), [3 * lineHeight, 3 * lineHeight + 4])
  field.text = ' none'
  assert.deepEqual(getHeights(), [lineHeight, lineHeight + 4])
  field.text = ' none\r kitchen\r office\r bath'
  assert.deepEqual(getHeights(), [4 * lineHeight, 4 * lineHeight + 4])
  // Other box types keep the box that #adjust gave them:
  field.boxType = symbol('fixed')
  assert.deepEqual(getHeights(), [4 * lineHeight, 4 * lineHeight + 4])
  field.rect = rect(0, 0, 200, 13)
  assert.deepEqual(getHeights(), [4 * lineHeight, 13 + 4])
  field.boxType = symbol('scroll')
  field.border = 0
  field.margin = 1
  field.boxDropShadow = 2
  field.wordWrap = false
  field.alignment = 'center'
  assert.deepEqual(
    [
      field.boxType,
      field.border,
      field.margin,
      field.boxDropShadow,
      field.wordWrap,
      field.alignment
    ],
    [symbol('scroll'), 0, 1, 2, false, 'center']
  )
})

test('tells the member under the mouse', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  player.mouseMove(point(30, 170))
  const { the, mouseV, member } = player.lingo
  assert.equal(the.mouseMember, member('list'))
  assert.equal(mouseV(), 170)
  player.mouseMove(point(400, 300))
  assert.equal(the.mouseMember, undefined)
})

test('tells the sprite clicked last', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  // Only sprites with scripts count, as sprite 1:
  player.mouseDown(point(40, 40))
  player.mouseUp(point(40, 40))
  assert.equal(player.lingo.the.clickOn, 1)
  player.mouseDown(point(400, 300))
  assert.equal(player.lingo.the.clickOn, 0)
})

test('hilites chunks of fields', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const field = player.lingo.member('list')
  await player.doLingo('hilite line 2 of field "list"')
  assert.deepEqual(field.selection, [6, 14])
  await player.doLingo('hilite char 1 to 3 of field "list"')
  assert.deepEqual(field.selection, [0, 3])
  await player.doLingo('hilite char the maxInteger of field "list"')
  assert.equal(field.selection, null)
})

test('keeps what prepareMovie sets on the sprites of the first frame', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  // The movie's prepareMovie moves sprites 20 and 1 back, and hides 20:
  assert.equal(player.getSprite(20).locZ, -1000)
  assert.equal(player.getSprite(1).locZ, -40)
  assert.equal(player.getSprite(20).visible, false)
})

test('counts the members of a cast library', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { the, castLib } = player.lingo
  assert.equal(the.numberOfMembers(castLib('Internal')), 25)
})

test('puppets sprites and sounds as Director 4 did', async () => {
  const sounds = []
  const player = await Player.load(new Movie(readTestMovie('player')), {
    playSound: (channel, sound) => sounds.push([channel, sound.name])
  })
  await player.doLingo(
    'puppetSprite 3, TRUE\rpuppetSound 2, member("sound1")'
  )
  assert.equal(player.getSprite(3).puppet, true)
  await player.doLingo('puppetSprite sprite(3), FALSE')
  assert.equal(player.getSprite(3).puppet, false)
  player.tick()
  assert.deepEqual(sounds, [[2, 'sound1']])
})

test('hands released puppets back to the score', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  // Lego Font Creator deletes its bricks this way, from channels the score
  // leaves empty:
  const channel = player.movie.score.channelCount
  await player.doLingo(
    `sprite(${channel}).puppet = 1\rsprite(${channel}).member = member(1)`
  )
  player.tick()
  assert.equal(player.getSprite(channel).memberNum, 1)
  await player.doLingo(`sprite(${channel}).puppet = 0`)
  player.tick()
  assert.equal(player.getSprite(channel).memberNum, 0)
})

// Measured in Director 8.5: sprites follow the score through their spans,
// except for what Lingo set in them, even to the score's own value:
test('follows the score through spans, keeping what Lingo set', async () => {
  const player = await Player.load(new Movie(readTestMovie('spans')))
  const frames = []
  for (let frame = 1; frame <= 5; frame++) {
    player.tick()
    frames.push(
      [1, 2, 3, 4, 5].map(channel => {
        const { memberNum, locH, locV, blend } = player.getSprite(channel)
        return memberNum ? [locH, locV, blend] : null
      })
    )
  }
  assert.deepEqual(frames, [
    [
      [100, 60, 100],
      [100, 120, 100],
      [100, 180, 100],
      [100, 240, 100],
      [100, 300, 100]
    ],
    [
      [140, 80, 100],
      [50, 140, 100],
      [140, 200, 50],
      [100, 260, 100],
      [50, 320, 100]
    ],
    [
      [180, 100, 100],
      [50, 160, 100],
      [180, 220, 50],
      [100, 280, 100],
      null
    ],
    [
      [220, 120, 100],
      [50, 180, 100],
      [220, 240, 50],
      [100, 300, 100],
      [220, 360, 100]
    ],
    [
      [260, 140, 100],
      [50, 200, 100],
      [260, 260, 50],
      [100, 320, 100],
      [260, 380, 100]
    ]
  ])
})

test('loops sounds and fades their volume', async () => {
  const sounds = []
  const volumes = []
  const player = await Player.load(new Movie(readTestMovie('player')), {
    playSound: (channel, sound, options) =>
      sounds.push([channel, sound.name, options]),
    setSoundVolume: (channel, volume, duration) =>
      volumes.push([channel, volume, duration])
  })
  await player.doLingo(
    'sound(1).play([#member: member("sound1"), #loopCount: 0, #volume: 0])'
  )
  player.tick()
  assert.deepEqual(sounds, [[1, 'sound1', { loopCount: 0, volume: 0 }]])
  assert.equal(player.lingo.sound(1).volume, 0)
  await player.doLingo('fadeTo(sound(1), 200, 10)')
  assert.equal(player.lingo.sound(1).volume, 200)
  assert.deepEqual(volumes, [[1, 200, 10]])
})

test('plays the last sound a frame gives each channel', async () => {
  const sounds = []
  const player = await Player.load(new Movie(readTestMovie('player')), {
    playSound: (channel, sound) => sounds.push([channel, sound.name])
  })
  await player.doLingo(
    'sound(1).play(member("sound1"))\r' +
    'sound(1).play(member("sound2"))'
  )
  assert.deepEqual(sounds, [])
  player.tick()
  player.tick()
  assert.deepEqual(sounds, [[1, 'sound2']])
})

test('reads the parameters of the page that embeds it', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')), {
    externalParams: { sw1: '1', sw2: '' }
  })
  const { externalParamValue } = player.lingo
  assert.equal(externalParamValue('sw1'), '1')
  assert.equal(externalParamValue('SW2'), '')
  assert.equal(externalParamValue('sw3'), undefined)
})

test('goes to markers relative to the current one', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const { go, marker } = player.lingo
  go('middle')
  assert.deepEqual([marker(-1), marker(0), marker(1)], [2, 5, 8])
  assert.equal(marker('main'), 8)
  go(symbol('next'))
  assert.equal(player.frame, 8)
  go(symbol('previous'))
  assert.equal(player.frame, 5)
  // Measured in Director 8.5: past the last marker, it is also the next one:
  go(10)
  assert.deepEqual([marker(-1), marker(0), marker(1)], [5, 8, 8])
})

test('runs Lingo that comes later, with the globals it declares', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  await player.doLingo('global gAnswer\rgAnswer = 6 * 7')
  assert.equal(player.lingo.globals.gAnswer, 42)
})

test('reports Lingo that fails to compile', async () => {
  const { player } = await loadPlayer()
  await player.doLingo('put (')
})

test('presses buttons in Flash sprites', async () => {
  // The form's red button, in its picker clip:
  const { player, sprite, flash } = await loadForm()
  const {
    width,
    height,
    matrix: [, , , , left, top]
  } = getSpriteBox(player.movie, sprite.state)
  const [rectLeft, rectTop, rectRight, rectBottom] = flash.movie.rect
  let loc = null
  for (let y = top; y < top + height && !loc; y++) {
    for (let x = left; x < left + width && !loc; x++) {
      const button = flash.getButtonAt(
        rectLeft + (x - left) * (rectRight - rectLeft) / width,
        rectTop + (y - top) * (rectBottom - rectTop) / height
      )
      loc = button?.item.id === 2 ? point(x, y) : null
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
  const { player, sprite, flash } = await loadForm()
  // The message field, at (50, 40) in the movie's pixels:
  const {
    width,
    height,
    matrix: [, , , , left, top]
  } = getSpriteBox(player.movie, sprite.state)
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
  assert.match(flash.urlRequests[0]?.url ?? '', /^lingo:send\(\)$/)
})

test('edits Director fields at the caret, which clicks place', async () => {
  const movie = new Movie(readTestMovie('player'))
  const player = await Player.load(movie)
  player.tick()
  // The caret text is in Open Sans, which the movie embeds:
  const sprite = player.getSprite(1)
  sprite.setMemberData(movie.members.find(({ name }) => name === 'caret'))
  const { member } = sprite
  member.text = 'hello'
  const { left, top } = sprite.rect
  const type = async (keys, modifiers) => {
    for (const key of keys) {
      await player.keyDown({ key, keyCode: 0, ...modifiers })
    }
  }
  // A click before the text puts the caret there, a drag to its end selects
  // it, and Shift moves its end:
  player.mouseDown(point(left + 1, top + 5))
  player.mouseUp(point(left + 1, top + 5))
  await type('x')
  assert.equal(member.text, 'xhello')
  player.mouseDown(point(left + 1, top + 5))
  player.mouseMove(point(left + 90, top + 5))
  player.mouseUp(point(left + 90, top + 5))
  assert.equal(player.getSelectedText(), 'xhello')
  await type(['ArrowLeft'], { shiftDown: true })
  await type('y')
  assert.equal(member.text, 'yo')
  // Pasted text goes in at the caret:
  player.pasteText('ab')
  assert.equal(member.text, 'yabo')
})

test('selects the word double-clicked in a Director field', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const sprite = player.getSprite(12)
  sprite.member.text = 'hello world'
  const { left, top } = sprite.rect
  for (let i = 0; i < 2; i++) {
    player.mouseDown(point(left + 1, top + 5))
    player.mouseUp(point(left + 1, top + 5))
  }
  assert.equal(player.getSelectedText(), 'hello')
})

test('moves the focus on with Tab from fields that auto tab', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  // The input field is editable, the second one is made so:
  const [first, second] = [12, 13].map(channel => player.getSprite(channel))
  second.editable = true
  first.member.text = 'abc'
  second.member.text = 'def'
  second.member.selection = [1, 1]
  first.member.autoTab = true
  const focus = () => player.lingo.the.keyboardFocusSprite
  const tab = () => player.keyDown({ key: '\t', keyCode: 48 })
  // Tab goes to the next editable sprite, with the selection it had there,
  // but does nothing in fields that don't auto tab:
  player.lingo.the.keyboardFocusSprite = 12
  await tab()
  assert.equal(focus(), 13)
  assert.deepEqual(second.member.selection, [1, 1])
  await tab()
  assert.equal(focus(), 13)
  assert.equal(second.member.text, 'def')
  // From the last one it goes round to the first, selecting all its text, as
  // focusing fields that auto tab does:
  second.member.autoTab = true
  await tab()
  assert.equal(focus(), 12)
  assert.deepEqual(first.member.selection, [0, 3])
  first.member.selection = [1, 1]
  player.lingo.the.keyboardFocusSprite = 13
  player.lingo.the.keyboardFocusSprite = 12
  assert.deepEqual(first.member.selection, [0, 3])
})

test('makes fields as Director 8.5 does', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const member = player.createObject(player.lingo.symbol('field'))
  assert.equal(member.type.name, 'field')
  assert.deepEqual([member.width, member.height], [200, 16])
  assert.equal(member.text, '')
  assert.equal(member.wordWrap, true)
  assert.equal(member.editable, false)
})

test('makes text members as Director 8.5 does', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  const member = player.createObject(player.lingo.symbol('text'))
  assert.equal(member.type.name, 'text')
  assert.deepEqual([member.width, member.height], [500, 15])
  assert.equal(member.text, '')
  assert.equal(member.editable, false)
  member.text = 'hello'
  assert.equal(member.text, 'hello')
})

test('reads and sets the fonts of fields and text members', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  // Fields give their styles as text, text members as lists of symbols, and
  // keep them when they're set before their text:
  const field = player.createObject(symbol('field'))
  field.fontSize = 14
  field.text = 'abc'
  assert.equal(field.fontSize, 14)
  field.fontSize = 12
  assert.deepEqual(
    [field.font, field.fontSize, field.fontStyle],
    ['Arial', 12, 'plain']
  )
  field.font = 'Georgia'
  field.fontSize = 20
  field.fontStyle = 'bold,italic'
  assert.deepEqual(
    [field.font, field.fontSize, field.fontStyle],
    ['Georgia', 20, 'bold,italic']
  )
  // Text members read them from their first character, and set them for all:
  const text = player.createObject(symbol('text'))
  text.text = 'abc'
  assert.deepEqual(text.fontStyle, list(symbol('plain')))
  text.color = rgb(255, 0, 0)
  text.fontStyle = list(symbol('bold'))
  text.fontSize = 9
  assert.deepEqual(
    [text.font, text.fontSize, text.fontStyle],
    ['Arial', 9, list(symbol('bold'))]
  )
})

test('reads and sets the selection of the focused field', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
  player.tick()
  const sprite = player.getSprite(12)
  sprite.member.text = 'hello'
  const { the } = player.lingo
  assert.deepEqual([the.selStart, the.selEnd], [0, 0])
  the.selStart = 1
  the.selEnd = 3
  assert.deepEqual(sprite.member.selection, [1, 3])
  assert.deepEqual([the.selStart, the.selEnd], [1, 3])
})

test('sends keys to the buttons of Flash sprites', async () => {
  // Enter sends the form's message:
  const { player, flash } = await loadForm()
  player.keyDown({ key: '\r', keyCode: 36 })
  assert.match(flash.urlRequests[0]?.url ?? '', /^lingo:send\(\)$/)
})

test('gets and posts text, with properties as form fields', async () => {
  // The servers answer with lines that end as on Unix and Windows:
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', data => (body += data))
    request.on('end', () =>
      response.end(`${request.method} ${request.url} ${body}\n\r\n`)
    )
  })
  await new Promise(resolve => server.listen(0, resolve))
  const url = `http://localhost:${server.address().port}/servlet`
  try {
    const player = await Player.load(new Movie(readTestMovie('player')))
    const { getNetText, postNetText, netDone, netTextResult } = player.lingo
    // Director 8.5 encodes the pluses that Lingo writes for spaces itself,
    // and gives the text with returns at the ends of its lines:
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
      'GET /servlet?action=get&date=2001-01-01%2B12%3A00 \r\r'
    )
    assert.equal(netTextResult(post), 'POST /servlet message=a+b%2Bc\r\r')
  } finally {
    server.close()
  }
})

test('calls handlers on objects that have them', async () => {
  const player = await Player.load(new Movie(readTestMovie('player')))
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
  const player = await Player.load(new Movie(readTestMovie('player')), {
    captureStage
  })
  const { the } = player.lingo
  assert.ok(equals(the.activeWindow.image.getPixel(1, 1), rgb(255, 0, 0)))
  const picture = image(4, 4, 32)
  picture.copyPixels(the.stage.image, rect(0, 0, 4, 4), rect(0, 0, 2, 2))
  assert.ok(equals(picture.getPixel(3, 3), rgb(255, 0, 0)))
})
