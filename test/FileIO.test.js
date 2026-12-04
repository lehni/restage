import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { createStorage } from '../src/runtime/FileIO.js'
import { readMovie } from './corpus.js'

async function createFile(options) {
  const player = await Player.load(new Movie(readMovie('legoEps')), {
    moviePath: '/movie/',
    ...options
  })
  const { newObject, xtra } = player.lingo
  return newObject(xtra('fileio'))
}

test('writes and reads files in storage', async () => {
  const file = await createFile()
  file.createFile('/movie/a.txt')
  file.openFile('/movie/a.txt', 2)
  file.writeString('a')
  file.closeFile()
  file.openFile('/movie/a.txt', 1)
  assert.equal(file.readFile(), 'a')
  assert.equal(file.status(), 0)
})

test('reports missing files', async () => {
  const file = await createFile()
  file.openFile('/movie/nope', 1)
  assert.equal(file.status(), -43)
  assert.equal(file.error(-43), 'File not found')
})

test('deletes files', async () => {
  const file = await createFile()
  file.createFile('/movie/a.txt')
  file.openFile('/movie/a.txt', 0)
  file.delete()
  file.openFile('/movie/a.txt', 1)
  assert.equal(file.status(), -43)
})

test('keeps files in the storage it is given', async () => {
  const items = new Map()
  const storage = {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key)
  }
  const file = await createFile({ storage })
  file.createFile('/movie/a.txt')
  file.openFile('/movie/a.txt', 2)
  file.writeString('ab')
  file.closeFile()
  assert.deepEqual([...items], [['/movie/a.txt', 'ab']])
})

test('saves user files on close', async () => {
  const saved = []
  const storage = createStorage()
  const file = await createFile({
    storage,
    saveFile: (name, text) => saved.push([name, text])
  })
  const name = file.displaySave('Save', 'a.txt')
  assert.equal(name, 'a.txt')
  file.openFile(name, 0)
  assert.equal(file.status(), -43)
  file.createFile(name)
  file.openFile(name, 2)
  file.writeString('x')
  file.closeFile()
  assert.deepEqual(saved, [['a.txt', 'x']])
  assert.equal(storage.getItem('a.txt'), null)
})
