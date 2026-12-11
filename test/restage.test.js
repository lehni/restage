import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const restage = fileURLToPath(new URL('../bin/restage.js', import.meta.url))
const movies = new URL('movies/', import.meta.url)

test('plays a movie with the files next to it', async t => {
  const movie = fileURLToPath(new URL('basic.dir', movies))
  const child = spawn(process.execPath, [
    restage,
    'play',
    movie,
    '-p',
    '8097',
    '-z',
    '2'
  ])
  t.after(() => child.kill())
  await once(child.stdout, 'data')
  const site = 'http://localhost:8097'
  const redirect = await fetch(`${site}/`, { redirect: 'manual' })
  const location = new URL(redirect.headers.get('Location'), site)
  assert.equal(location.pathname, '/restage/player/')
  assert.equal(`${location.searchParams}`, 'movie=%2Fbasic.dir&zoom=2')
  // The page loads the player next to it:
  const page = await (await fetch(location)).text()
  const [, script] = page.match(/<script type="module" src="([^"]+)"/)
  assert.equal((await fetch(new URL(script, location))).status, 200)
  // The movie reaches the files next to it by their names:
  const sound = await fetch(`${site}/sound1.wav`)
  assert.deepEqual(
    Buffer.from(await sound.arrayBuffer()),
    readFileSync(new URL('sound1.wav', movies))
  )
})
