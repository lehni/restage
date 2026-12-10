import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import {
  getScriptIndex,
  readCompiledScripts,
  writeScript
} from '../../src/lingo/bytecode.js'
import { parseScript } from '../../src/lingo/parse.js'
import { readTestMovie, testMovieNames } from '../helpers/movies.js'

// Lingo ignores case, and the compiled names keep the spelling they were
// first given in the movie:
const toLowerCase = names => names.map(name => name.toLowerCase())

test('reads the handlers, properties and globals of compiled scripts', () => {
  for (const key of testMovieNames) {
    const movie = new Movie(readTestMovie(key))
    const compiledScripts = readCompiledScripts(movie)
    for (const member of movie.members) {
      if (member.type === 'script' && member.source.trim()) {
        const { handlers, properties, globals } = parseScript(member.source)
        const compiled = compiledScripts.get(member)
        const message = `${key}: ${member.name}`
        assert.deepEqual(
          compiled.handlers.map(({ name, params }) =>
            toLowerCase([name, ...params])
          ),
          handlers.map(({ name, params }) => toLowerCase([name, ...params])),
          message
        )
        assert.deepEqual(
          toLowerCase(compiled.properties),
          toLowerCase(properties),
          message
        )
        assert.deepEqual(
          new Set(toLowerCase(compiled.globals)),
          new Set(toLowerCase(globals)),
          message
        )
        assert.deepEqual(
          compiled.handlers.map(({ globals }) => new Set(toLowerCase(globals))),
          handlers.map(({ globals }) => new Set(toLowerCase(globals))),
          message
        )
      }
    }
  }
})

test('writes compiled scripts back as Director wrote them', () => {
  for (const key of testMovieNames) {
    const movie = new Movie(readTestMovie(key))
    const { container } = movie
    for (const [member, script] of readCompiledScripts(movie)) {
      assert.deepEqual(
        Buffer.from(writeScript(script)),
        clearStringPadding(
          container.getPayload(getScriptIndex(container, member))
        ),
        `${key}: ${member.name}`
      )
    }
  }
})

// Director pads strings of odd length with whatever was in memory, where we
// write a zero:
function clearStringPadding(payload) {
  const bytes = Buffer.from(payload)
  const count = bytes.readUInt16BE(78)
  const records = bytes.readUInt32BE(80)
  const data = bytes.readUInt32BE(88)
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32BE(records + i * 8) === 1) {
      const start = data + bytes.readUInt32BE(records + i * 8 + 4)
      const length = bytes.readUInt32BE(start)
      if (length % 2) {
        bytes[start + 4 + length] = 0
      }
    }
  }
  return bytes
}
