import { readFileSync } from 'node:fs'
import { Movie } from '../../src/Movie.js'
import { replaceMember } from '../../src/editMovie.js'
import { Player } from '../../src/runtime/Player.js'
import { formSwf } from './swf.js'

// The movies Director 8.5 made for the tests, from the generators next to
// them in test/movies:
export function readTestMovie(name) {
  return new Uint8Array(
    readFileSync(new URL(`../movies/${name}.dir`, import.meta.url))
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
