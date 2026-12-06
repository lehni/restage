import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { readCompiledScripts } from '../../src/lingo/bytecode.js'
import { parseScript } from '../../src/lingo/parse.js'
import { corpus, readMovie } from '../corpus.js'

// Lingo ignores case, and the compiled names keep the spelling they were
// first given in the movie:
const toLowerCase = names => names.map(name => name.toLowerCase())

test('reads the handlers, properties and globals of compiled scripts', () => {
  for (const key of Object.keys(corpus)) {
    const movie = new Movie(readMovie(key))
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
