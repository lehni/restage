import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { point } from '../src/lingo/values.js'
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

test('tells the numbers of members', async () => {
  const { player } = await loadPlayer()
  const { the, member } = player.lingo
  const { name } = player.movie.members.find(({ name }) => name)
  assert.equal(the.number(member(name)), member(name).number)
  assert.equal(the.number(member('nope')), -1)
})
