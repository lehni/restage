import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { decodeBitmap } from '../src/bitmaps.js'
import { readCompiledScripts } from '../src/lingo/bytecode.js'
import {
  addMember,
  copyMembers,
  emptyMovie,
  replaceMember
} from '../src/editMovie.js'
import { Player } from '../src/runtime/Player.js'
import { point } from '../src/lingo/values.js'
import { rectangleSwf } from './helpers/swf.js'
import { readRifxTestMovie, readTestMovie } from './helpers/movies.js'
import { readFileSync } from 'node:fs'
import {
  getView,
  readListItems,
  readPascalString
} from '../src/bytes.js'
import { historyShockwave, playgroundShockwave, readMovie } from './corpus.js'

// A bitmap of the same name but another size in both movies:
function findChangedBitmap(target, source) {
  return target.members.find(
    member => (
      member.type === 'bitmap' &&
      source.members.some(
        other => (
          other.type === 'bitmap' &&
          other.name === member.name &&
          other.width !== member.width
        )
      )
    )
  ).name
}

test('copies members from another movie', async () => {
  const target = new Movie(readMovie('legoEps'))
  const source = new Movie(readMovie('legoProjector'))
  const name = findChangedBitmap(target, source)
  const movie = new Movie(await copyMembers(target, source, [name]))
  const copied = movie.members.find(member => member.name === name)
  const original = source.members.find(member => member.name === name)
  assert.deepEqual(
    [copied.width, copied.height, copied.slot],
    [
      original.width,
      original.height,
      target.members.find(member => member.name === name).slot
    ]
  )
  assert.deepEqual(
    decodeBitmap(movie, copied).rgba,
    decodeBitmap(source, original).rgba
  )
  // Everything else stays as it was:
  const other = target.members.find(
    member => member.type === 'bitmap' && member.name !== name
  )
  assert.deepEqual(
    decodeBitmap(movie, movie.getMember(other.slot, other.castLib)).rgba,
    decodeBitmap(target, other).rgba
  )
  assert.equal(movie.members.length, target.members.length)
})

test('refuses members it cannot copy', async () => {
  const target = new Movie(readTestMovie('basic'))
  await assert.rejects(
    () => copyMembers(target, new Movie(readTestMovie('player')), ['nope']),
    /^Error: Unknown member: 'nope'\.$/
  )
  await assert.rejects(
    () => copyMembers(target, new Movie(readRifxTestMovie('player')), []),
    /^Error: Unable to copy members between RIFX and XFIR movies\.$/
  )
})

test('replaces the source of a script', async () => {
  const target = new Movie(readTestMovie('player'))
  const script = target.members.find(member => member.name === 'checker')
  const source = script.source.replaceAll('"check"', '"check\t"')
  const movie = new Movie(await replaceMember(target, script.name, source))
  const replaced = movie.getMember(script.slot, script.castLib)
  assert.equal(replaced.source, source)
  const compiled = readCompiledScripts(movie).get(replaced)
  const original = readCompiledScripts(target).get(script)
  assert.ok(original.literals.some(({ value }) => value === 'check'))
  assert.deepEqual(
    compiled.literals,
    original.literals.map(literal =>
      literal.value === 'check' ? { ...literal, value: 'check\t' } : literal
    )
  )
  const getInstructions = ({ handlers }) =>
    handlers.map(({ instructions }) => instructions)
  assert.deepEqual(getInstructions(compiled), getInstructions(original))
  // Everything else stays as it was:
  assert.deepEqual(
    movie.members.filter(member => member !== replaced),
    target.members.filter(member => member.index !== script.index)
  )
})

test('adds handlers with names new to the cast', async () => {
  const target = new Movie(readTestMovie('basic'))
  const script = target.members.find(member => member.name === 'start')
  const source = (
    script.source +
    '\non mouseUp\n  global gClickLoc\n  gClickLoc = the mouseLoc\nend\n'
  )
  const movie = new Movie(await replaceMember(target, script.name, source))
  const { names } = readCompiledScripts(movie).get(
    movie.members.find(member => member.name === 'start')
  )
  assert.ok(names.includes('gClickLoc'))
  // The script's header marks the events it handles, by their vector slot:
  const { header } = readCompiledScripts(movie).get(
    movie.members.find(member => member.name === 'start')
  )
  assert.equal(getView(header).getUint32(56) & (1 << 1), 1 << 1)
  const player = await Player.load(movie)
  player.tick()
  player.mouseDown(point(20, 30))
  player.mouseUp(point(20, 30))
  assert.deepEqual(player.lingo.globals.gClickLoc, point(20, 30))
})

test('refuses sources it cannot encode', async () => {
  const target = new Movie(readTestMovie('player'))
  await assert.rejects(
    () => replaceMember(target, 'checker', '-- →'),
    /^Error: Unable to encode '→' in MacRoman\.$/
  )
})

test('replaces bitmaps with Flash movies', async () => {
  const target = new Movie(readTestMovie('basic'))
  const bitmap = target.members.find(
    member => member.type === 'bitmap' && member.width
  )
  const movie = new Movie(
    await replaceMember(target, bitmap.name, rectangleSwf)
  )
  const flash = movie.getMember(bitmap.slot, bitmap.castLib)
  assert.deepEqual(
    [flash.name, flash.xtraName, flash.width, flash.height, flash.regPoint],
    [bitmap.name, 'flash', 20, 10, bitmap.regPoint]
  )
  assert.deepEqual(flash.swf, rectangleSwf)
  // The bitmap's thumbnail and alpha channel go, as Flash members have none,
  // and Director drops the media of members that keep one when it saves the
  // movie:
  assert.deepEqual(
    movie.container.getChildren(flash.index).map(({ tag }) => tag),
    ['XMED']
  )
  // Everything else stays as it was:
  assert.deepEqual(
    movie.members.filter(member => member !== flash),
    target.members.filter(member => member.index !== bitmap.index)
  )
})

test('replaces Flash movies in Shockwave movies', async () => {
  // XFIR and RIFX, with the mail window's movie outside the initial load
  // segment:
  for (const file of [historyShockwave, playgroundShockwave]) {
    const target = new Movie(new Uint8Array(readFileSync(file)))
    const window = target.members.find(member => member.name === 'mail window')
    const movie = new Movie(
      await replaceMember(target, 'mail window', rectangleSwf)
    )
    const flash = movie.getMember(window.slot, window.castLib)
    assert.deepEqual(flash.swf, rectangleSwf)
    assert.deepEqual(
      movie.members.filter(member => member !== flash),
      target.members.filter(member => member.index !== window.index)
    )
  }
})

test('replaces bitmaps in Shockwave movies', async () => {
  // Their members sit in the initial load segment, and their media changes
  // its tag:
  const target = new Movie(new Uint8Array(readFileSync(playgroundShockwave)))
  const bitmap = target.members.find(
    member => member.type === 'bitmap' && member.width
  )
  const movie = new Movie(
    await replaceMember(target, bitmap.name, rectangleSwf)
  )
  const flash = movie.getMember(bitmap.slot, bitmap.castLib)
  assert.deepEqual(
    [flash.name, flash.xtraName, flash.swf],
    [bitmap.name, 'flash', rectangleSwf]
  )
  assert.deepEqual(
    movie.members.filter(member => member !== flash),
    target.members.filter(member => member.index !== bitmap.index)
  )
})

test('refuses assets it cannot replace', async () => {
  const target = new Movie(readTestMovie('basic'))
  const script = target.members.find(member => member.type === 'script')
  const bitmap = target.members.find(member => member.type === 'bitmap')
  await assert.rejects(
    () => replaceMember(target, bitmap.name, new Uint8Array([1, 2, 3])),
    /^Error: Unsupported content for '.*'\.$/
  )
  await assert.rejects(
    () => replaceMember(target, script.name, rectangleSwf),
    /^Error: Unable to replace '.*': no media\.$/
  )
})

test('adds Flash members in the first free slot', async () => {
  const target = new Movie(readTestMovie('basic'))
  const movie = new Movie(await addMember(target, 'rectangle', rectangleSwf))
  const flash = movie.members.find(member => member.name === 'rectangle')
  const usedSlots = target.members
    .filter(member => member.castLib === 1)
    .map(member => member.slot)
  const freeSlot = Array.from(
    { length: usedSlots.length + 1 },
    (_, i) => i + 1
  ).find(slot => !usedSlots.includes(slot))
  assert.deepEqual(
    [flash.castLib, flash.slot, flash.xtraName, flash.width, flash.height],
    [1, freeSlot, 'flash', 20, 10]
  )
  assert.deepEqual(flash.swf, rectangleSwf)
  assert.deepEqual(
    movie.members.filter(member => member !== flash),
    target.members
  )
})

test('adds Flash members with their registration points', async () => {
  const target = new Movie(readTestMovie('basic'))
  const movie = new Movie(
    await addMember(target, 'rectangle', rectangleSwf, { regPoint: [0, 8] })
  )
  const flash = movie.members.find(member => member.name === 'rectangle')
  assert.deepEqual(flash.regPoint, [0, 8])
})

test('refuses members it cannot add', async () => {
  const target = new Movie(readTestMovie('basic'))
  const { name } = target.members.find(member => member.type === 'bitmap')
  await assert.rejects(
    () => addMember(target, name, rectangleSwf),
    /^Error: Unable to add '.*': the movie has it\.$/
  )
  await assert.rejects(
    () => addMember(target, 'script', 'on startMovie\rend'),
    /^Error: Unable to add 'script': only Flash movies can be added\.$/
  )
  const shockwave = new Movie(new Uint8Array(readFileSync(playgroundShockwave)))
  await assert.rejects(
    () => addMember(shockwave, 'rectangle', rectangleSwf),
    /^Error: Unable to add members to Shockwave movies\.$/
  )
})

test('empties movies', async () => {
  const original = new Movie(readTestMovie('player'))
  const bytes = emptyMovie(original)
  const movie = new Movie(bytes)
  // The casts stay, without their members, and the score without frames:
  assert.deepEqual(
    movie.container.casts.map(({ name }) => name),
    original.container.casts.map(({ name }) => name)
  )
  assert.equal(movie.members.length, 0)
  assert.deepEqual([movie.score.frames, movie.score.labels], [[], []])
  assert.equal(movie.score.channelCount, original.score.channelCount)
  await Player.load(movie)
  // Neither the members' names nor the file info's creator, last author and
  // path stay in the file:
  const info = original.container.getFirst('VWFI')
  const names = [
    ...original.members.map(({ name }) => name).filter(Boolean),
    ...readListItems(info, getView(info).getUint32(0))
      .slice(1, 4)
      .map(item => readPascalString(item))
  ]
  // Director's font map, in every movie, explains itself in words of its own:
  const text = movie.container.resources
    .slice(1)
    .filter(({ tag }) => tag !== 'FXmp')
    .map(({ payload }) => Buffer.from(payload).toString('latin1'))
    .join('')
  assert.deepEqual(
    names.filter(name => text.includes(name)),
    []
  )
  // Nor do the members' chunks and their media:
  const tags = movie.container.resources.map(({ tag }) => tag)
  assert.deepEqual(
    ['CASt', 'BITD', 'ALFA', 'STXT', 'XMED', 'Lscr', 'snd '].filter(tag =>
      tags.includes(tag)
    ),
    []
  )
})

test('refuses to empty Shockwave movies', () => {
  const movie = new Movie(new Uint8Array(readFileSync(playgroundShockwave)))
  assert.throws(
    () => emptyMovie(movie),
    /^Error: Unable to rewrite Shockwave movies\.$/
  )
})
