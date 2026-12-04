import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Movie } from '../src/Movie.js'
import { exportMovie } from '../src/export.js'
import { readMovie, pythonScripts } from './corpus.js'
import { readPng } from './helpers/readPng.js'

test('exports a movie', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'restage-'))
  t.after(() => rmSync(directory, { recursive: true }))
  await exportMovie(new Movie(readMovie('playground')), directory)

  const movie = JSON.parse(readFileSync(join(directory, 'movie.json'), 'utf8'))
  assert.equal(movie.schema, 1)
  assert.deepEqual(
    movie.casts.map(({ number, name }) => [number, name]),
    [[1, 'internal'], [2, 'items']]
  )
  const cast = JSON.parse(readFileSync(join(directory, 'cast.json'), 'utf8'))
  assert.equal(cast.filter(member => member.castLib === 1).length, 162)
  assert.ok(cast.every(member => !('source' in member) && !('swf' in member)))

  // The scripts are the same files the Python exporter wrote:
  const scripts = join(directory, '1-internal/scripts')
  const files = readdirSync(scripts)
  assert.deepEqual(files.sort(), readdirSync(pythonScripts).sort())
  for (const file of files) {
    assert.deepEqual(
      readFileSync(join(scripts, file)),
      readFileSync(join(pythonScripts, file)),
      file
    )
  }

  const flash = readdirSync(directory, { recursive: true }).filter(
    file => file.endsWith('.swf')
  )
  assert.equal(flash.length, 14)

  const bitmaps = readdirSync(directory, { recursive: true }).filter(
    file => file.endsWith('.png')
  )
  assert.ok(bitmaps.length > 0)
  for (const file of bitmaps) {
    const { width, height, rgba } = readPng(join(directory, file))
    assert.equal(rgba.length, width * height * 4, file)
  }
  for (const member of cast.filter(member => member.file)) {
    assert.ok(readFileSync(join(directory, member.file)).length > 0)
  }
})

test('exports the score', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'restage-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const movie = new Movie(readMovie('rubik'))
  await exportMovie(movie, directory)

  const score = JSON.parse(readFileSync(join(directory, 'score.json'), 'utf8'))
  assert.equal(score.frames.length, 39)
  assert.deepEqual(score.labels, movie.score.labels)
  assert.deepEqual(score.spans, movie.score.spans)
})
