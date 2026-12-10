import { readdirSync, readFileSync } from 'node:fs'
import { Movie } from '../../src/Movie.js'
import { getView } from '../../src/bytes.js'
import { replaceMember } from '../../src/editMovie.js'
import { Player } from '../../src/runtime/Player.js'
import { formSwf } from './swf.js'

// The movies Director made for the tests, from the generators next to them
// in test/movies, and the hosts that ran them:
export const testMovieNames = readdirSync(
  new URL('../movies/', import.meta.url)
)
  .filter(name => name.endsWith('.dir'))
  .map(name => name.slice(0, -4))

export function readTestMovie(name) {
  return new Uint8Array(
    readFileSync(new URL(`../movies/${name}.dir`, import.meta.url))
  )
}

// The Shockwave movies Director published of them:
export function readTestShockwave(name) {
  return new Uint8Array(
    readFileSync(new URL(`../movies/${name}.dcr`, import.meta.url))
  )
}

// The player movie with the form in place of its Flash rectangle, which
// sprite 7 shows:
export async function loadForm() {
  const target = new Movie(readTestMovie('player'))
  const movie = new Movie(await replaceMember(target, 'rectangle', formSwf))
  const player = await Player.load(movie)
  player.tick()
  const sprite = player.getSprite(7)
  return { player, sprite, flash: sprite.getFlash() }
}

// A movie of the tests as a Mac saves it, in RIFX: big-endian, with fourCCs in
// reading order. Only the container's own numbers change, in the file header,
// the chunk headers, imap, mmap and KEY*. What chunks hold is big-endian in
// both:
export function readRifxTestMovie(name) {
  const bytes = readTestMovie(name)
  const source = getView(bytes)
  const result = bytes.slice()
  const view = getView(result)
  const swap32 = offset =>
    view.setUint32(offset, source.getUint32(offset, true))
  const swap16 = offset =>
    view.setUint16(offset, source.getUint16(offset, true))
  const swapTag = offset =>
    result.set(bytes.subarray(offset, offset + 4).reverse(), offset)
  swapTag(0)
  swap32(4)
  swapTag(8)
  // Map and key tables: a header of two u16 lengths and u32 counts, then
  // entries of u32 fields, the mmap's with two u16 flags, and their tags:
  const swapTable = (start, swapEntry) => {
    const headerLength = source.getUint16(start, true)
    const entryLength = source.getUint16(start + 2, true)
    const count = source.getUint32(start + 8, true)
    swap16(start)
    swap16(start + 2)
    for (let offset = 4; offset < headerLength; offset += 4) {
      swap32(start + offset)
    }
    for (let i = 0; i < count; i++) {
      swapEntry(start + headerLength + i * entryLength)
    }
  }
  for (let offset = 12; offset < bytes.length;) {
    // XFIR's tags read backwards on disk:
    const tag = String.fromCharCode(...bytes.subarray(offset, offset + 4))
    const length = source.getUint32(offset + 4, true)
    const start = offset + 8
    swapTag(offset)
    swap32(offset + 4)
    if (tag === 'pami') {
      for (let field = 0; field + 4 <= length; field += 4) {
        swap32(start + field)
      }
    } else if (tag === 'pamm') {
      swapTable(start, entry => {
        swapTag(entry)
        swap32(entry + 4)
        swap32(entry + 8)
        swap16(entry + 12)
        swap16(entry + 14)
        swap32(entry + 16)
      })
    } else if (tag === '*YEK') {
      swapTable(start, entry => {
        swap32(entry)
        swap32(entry + 4)
        swapTag(entry + 8)
      })
    }
    offset = start + length + (length % 2)
  }
  return result
}
