import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { decodeBitmap } from '../src/bitmaps.js'
import { copyMembers, replaceAsset, replaceText } from '../src/editMovie.js'
import { rectangleSwf } from './helpers/swf.js'
import { readMovie } from './corpus.js'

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

test('copies members from another movie', () => {
  const target = new Movie(readMovie('legoEps'))
  const source = new Movie(readMovie('legoProjector'))
  const name = findChangedBitmap(target, source)
  const movie = new Movie(copyMembers(target, source, [name]))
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

test('refuses members it cannot copy', () => {
  const target = new Movie(readMovie('legoEps'))
  assert.throws(
    () => copyMembers(target, new Movie(readMovie('legoProjector')), ['nope']),
    /^Error: Unknown member: 'nope'\.$/
  )
  assert.throws(
    () => copyMembers(target, new Movie(readMovie('rubikMx2004')), []),
    /^Error: Unable to copy members between RIFX and XFIR movies\.$/
  )
})

test('replaces text in scripts', () => {
  const target = new Movie(readMovie('legoEps'))
  const script = target.members.find(
    member => member.type === 'script' && member.source.includes('end')
  )
  const movie = new Movie(replaceText(target, script.name, 'end', 'end -- é'))
  const replaced = movie.getMember(script.slot, script.castLib)
  assert.equal(replaced.source, script.source.replaceAll('end', 'end -- é'))
  // Everything else stays as it was:
  assert.deepEqual(
    movie.members.filter(member => member !== replaced),
    target.members.filter(member => member.index !== script.index)
  )
})

test('refuses text it cannot replace', () => {
  const target = new Movie(readMovie('legoEps'))
  const { name } = target.members.find(member => member.type === 'script')
  assert.throws(
    () => replaceText(target, name, 'nope', ''),
    /^Error: Unknown text: 'nope'\.$/
  )
  assert.throws(
    () => replaceText(target, name, 'end', '→'),
    /^Error: Unable to encode '→' in MacRoman\.$/
  )
})

test('replaces bitmaps with Flash movies', () => {
  const target = new Movie(readMovie('legoEps'))
  const bitmap = target.members.find(
    member => member.type === 'bitmap' && member.width
  )
  const movie = new Movie(replaceAsset(target, bitmap.name, rectangleSwf))
  const flash = movie.getMember(bitmap.slot, bitmap.castLib)
  assert.deepEqual(
    [flash.name, flash.xtraName, flash.width, flash.height, flash.regPoint],
    [bitmap.name, 'flash', 20, 10, bitmap.regPoint]
  )
  assert.deepEqual(flash.swf, rectangleSwf)
  // Everything else stays as it was:
  assert.deepEqual(
    movie.members.filter(member => member !== flash),
    target.members.filter(member => member.index !== bitmap.index)
  )
})

test('refuses assets it cannot replace', () => {
  const target = new Movie(readMovie('legoEps'))
  const script = target.members.find(member => member.type === 'script')
  const bitmap = target.members.find(member => member.type === 'bitmap')
  assert.throws(
    () => replaceAsset(target, bitmap.name, new Uint8Array([1, 2, 3])),
    /^Error: Unsupported asset for '.*'\.$/
  )
  assert.throws(
    () => replaceAsset(target, script.name, rectangleSwf),
    /^Error: Unable to replace '.*': no media\.$/
  )
})
