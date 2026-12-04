#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { Movie } from '../src/Movie.js'
import { exportMovie } from '../src/export.js'

const [command, file, ...options] = process.argv.slice(2)
const outputIndex = options.indexOf('-o')
const directory = outputIndex >= 0
  ? options[outputIndex + 1]
  : file?.replace(/\.[^.]+$/, '') + '_export'
if (command === 'export' && file && directory) {
  const movie = new Movie(new Uint8Array(readFileSync(file)))
  await exportMovie(movie, directory, { file })
  console.log(`Exported ${movie.members.length} members to ${directory}`)
} else {
  console.error('Usage: restage export <movie.dir> [-o <directory>]')
  process.exit(1)
}
