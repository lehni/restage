import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { createStorage } from '../src/runtime/FileIO.js'
import { readText } from '../src/bytes.js'
import { readTestMovie } from './helpers/movies.js'

async function createFile(options) {
  const player = await Player.load(new Movie(readTestMovie('basic')), {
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
    saveFile: (name, bytes) => saved.push([name, readText(bytes)])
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

// A behaviour that asks the user for a file and reads it, as compiled:
async function openUserFile(picked) {
  const player = await Player.load(new Movie(readTestMovie('basic')), {
    moviePath: '/movie/',
    openFile: () => Promise.resolve(picked)
  })
  const { newObject, xtra } = player.lingo
  const reader = {
    *open() {
      const file = newObject(xtra('fileio'))
      this.name = yield* file.displayOpen()
      file.openFile(this.name, 1)
      this.text = file.readFile()
    }
  }
  player.callHandler(reader, 'open')
  await new Promise(resolve => setTimeout(resolve))
  player.tick()
  return reader
}

test('opens files the user picks', async () => {
  const reader = await openUserFile({ name: 'a.ai', text: 'x\r\ny' })
  assert.deepEqual([reader.name, reader.text], ['a.ai', 'x\r\ny'])
})

test('returns nothing when the user cancels', async () => {
  const reader = await openUserFile(null)
  assert.equal(reader.name, '')
})

test('names the files and folders in folders of the movie', async () => {
  const storage = createStorage()
  for (const path of ['/movie/b.txt', '/movie/A.txt', '/movie/sub/x.txt']) {
    storage.setItem(path, '')
  }
  const player = await Player.load(new Movie(readTestMovie('basic')), {
    moviePath: '/movie/',
    storage
  })
  const { getNthFileNameInFolder } = player.lingo
  // In the Mac's order, by name:
  const names = [1, 2, 3, 4].map(n => getNthFileNameInFolder('/movie', n))
  assert.deepEqual(names, ['A.txt', 'b.txt', 'sub', ''])
  assert.equal(getNthFileNameInFolder('/movie/sub/', 1), 'x.txt')
  assert.equal(getNthFileNameInFolder('/nope', 1), '')
})
