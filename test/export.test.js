import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Movie } from '../src/Movie.js'
import { exportMovie } from '../src/export.js'
import {
  playgroundShockwave,
  pythonScripts,
  readMovie
} from './corpus.js'
import { readPng } from './helpers/readPng.js'

test('exports media when a script does not compile', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'restage-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const movie = new Movie(readMovie('legoProjector'))
  const script = movie.members.find(member => member.name === 'Button')
  script.source = 'on mouseUp me\n  if then\nend\n'
  t.mock.method(console, 'warn', () => {}) // Keep the test output clean.
  await exportMovie(movie, directory)
  const files = readdirSync(join(directory, '2-Scripts/scripts'))
  assert.ok(files.includes('0008-Button.ls'))
  assert.ok(!files.some(file => file.endsWith('.js')))
  assert.equal(console.warn.mock.callCount(), 1)
})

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
  // Media only goes into files:
  assert.ok(
    cast.every(member =>
      ['source', 'swf', 'font', 'samples', 'mp3'].every(key => !(key in member))
    )
  )

  // The scripts are the files the Python exporter wrote as .lingo, in UTF-8
  // instead of MacRoman:
  const scripts = join(directory, '1-internal/scripts')
  const files = readdirSync(scripts).filter(file => file.endsWith('.ls'))
  const getPythonFile = file => file.replace(/\.ls$/, '.lingo')
  assert.deepEqual(
    files.map(getPythonFile).sort(),
    readdirSync(pythonScripts).sort()
  )
  const macRoman = new TextDecoder('macintosh')
  for (const file of files) {
    assert.equal(
      readFileSync(join(scripts, file), 'utf8'),
      macRoman.decode(readFileSync(join(pythonScripts, getPythonFile(file)))),
      file
    )
  }

  // Next to each script, its compiled JS and source map:
  for (const file of files) {
    const name = file.replace(/\.ls$/, '')
    const code = readFileSync(join(scripts, `${name}.js`), 'utf8')
    assert.ok(code.endsWith(`//# sourceMappingURL=${name}.js.map\n`), name)
    const map = JSON.parse(
      readFileSync(join(scripts, `${name}.js.map`), 'utf8')
    )
    assert.deepEqual(map.sources, [file])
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
  // Embedded fonts as OpenType, sounds as WAV:
  const getFiles = extension =>
    readdirSync(directory, { recursive: true }).filter(file =>
      file.endsWith(extension)
    )
  assert.equal(getFiles('.otf').length, 2)
  assert.equal(getFiles('.wav').length, 4)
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

test('exports the MP3 sounds of Shockwave movies', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'restage-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const movie = new Movie(new Uint8Array(readFileSync(playgroundShockwave)))
  await exportMovie(movie, directory)
  const files = readdirSync(directory, { recursive: true }).filter(file =>
    file.endsWith('.mp3')
  )
  assert.equal(files.length, 4)
  // Each starts with an MPEG audio frame:
  for (const file of files) {
    const [first, second] = readFileSync(join(directory, file))
    assert.ok(first === 0xff && (second & 0xe0) === 0xe0, file)
  }
})
