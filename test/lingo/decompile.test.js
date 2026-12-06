import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { readCompiledScripts } from '../../src/lingo/bytecode.js'
import { decompileScript } from '../../src/lingo/decompile.js'
import { parseScript } from '../../src/lingo/parse.js'
import { corpus, readMovie } from '../corpus.js'
import { normalize } from '../helpers/lingo.js'

test('decompiles scripts back to their source', () => {
  for (const key of Object.keys(corpus)) {
    const movie = new Movie(readMovie(key))
    const compiledScripts = readCompiledScripts(movie)
    for (const member of movie.members) {
      if (member.type === 'script' && member.source.trim()) {
        const source = decompileScript(compiledScripts.get(member))
        assert.deepEqual(
          normalize(parseScript(source).handlers),
          normalize(parseScript(member.source).handlers),
          `${key}: ${member.name}`
        )
      }
    }
  }
})
