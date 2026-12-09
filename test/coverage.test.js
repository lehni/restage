import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { replaceMember } from '../src/editMovie.js'
import { Player } from '../src/runtime/Player.js'
import { getCoverage } from '../src/coverage.js'
import { readTestMovie } from './helpers/movies.js'

test('counts the Lingo scripts use, with what the runtime provides', async () => {
  const target = new Movie(readTestMovie('basic'))
  const script = target.members.find(member => member.name === 'start')
  const source = [
    'on countMe',
    '  updateStage',
    '  updateStage',
    '  noSuchCommand',
    '  countMe()',
    '  x = the mouseLoc',
    '  x = the noSuchThing',
    '  x = sprite(1).loc',
    '  x = sprite(1).noSuchProperty',
    '  x = field 1',
    '  x = x.ilk',
    'end'
  ].join('\r')
  const movie = new Movie(await replaceMember(target, script.name, source))
  const { functions, properties, objects } = getCoverage(
    await Player.load(movie)
  )
  // The other scripts don't call updateStage:
  assert.deepEqual(functions.get('updatestage'), {
    name: 'updateStage',
    count: 2,
    isSupported: true
  })
  assert.equal(functions.get('nosuchcommand').isSupported, false)
  // The movie's own handlers aren't Director's:
  assert.equal(functions.has('countme'), false)
  assert.equal(properties.get('mouseloc').isSupported, true)
  assert.equal(properties.get('nosuchthing').isSupported, false)
  assert.equal(objects.get('loc').isSupported, true)
  assert.equal(objects.get('nosuchproperty').isSupported, false)
  // What the compiler reads in other ways:
  assert.equal(functions.get('field').isSupported, true)
  assert.equal(objects.get('ilk').isSupported, true)
})
