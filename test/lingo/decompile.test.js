import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../../src/Movie.js'
import { readCompiledScripts } from '../../src/lingo/bytecode.js'
import { decompileScript } from '../../src/lingo/decompile.js'
import { parseScript } from '../../src/lingo/parse.js'
import { readTestMovie, testMovieNames } from '../helpers/movies.js'
import { normalize } from '../helpers/lingo.js'
import { replaceMember } from '../../src/editMovie.js'

test('decompiles ifs that end case branches with an empty else', async () => {
  // The jump past the else is the branch's jump past the case:
  const source = [
    'on pick a, b',
    '  case a of',
    '    1:',
    '      if b then',
    '        put 1',
    '      else',
    '        -- nothing yet',
    '      end if',
    '  end case',
    'end'
  ].join('\r')
  const target = new Movie(readTestMovie('basic'))
  const { name } = target.members.find(member => member.type === 'script')
  const movie = new Movie(await replaceMember(target, name, source))
  const member = movie.members.find(member => member.name === name)
  assert.deepEqual(
    normalize(
      parseScript(decompileScript(readCompiledScripts(movie).get(member)))
        .handlers
    ),
    normalize(parseScript(source).handlers)
  )
})

test('decompiles scripts back to their source', () => {
  for (const key of testMovieNames) {
    const movie = new Movie(readTestMovie(key))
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
