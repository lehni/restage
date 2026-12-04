// Director's FileIO Xtra. Files under `the moviePath` live in the player's
// storage, which is the browser's localStorage in the player page.

// FileIO's status codes and their messages:
const messages = {
  0: 'OK',
  [-38]: 'File not open',
  [-43]: 'File not found',
  [-48]: 'Duplicate file name'
}

export class FileIO {
  constructor(player) {
    this.player = player
    this.path = null
    this.text = ''
    this.position = 0
    this.code = 0
  }

  createFile(path) {
    const { storage } = this.player
    if (storage.getItem(path) === null) {
      storage.setItem(path, '')
      this.code = 0
    } else {
      this.code = -48
    }
  }

  // Modes: 0 to read and write, 1 to read, 2 to write:
  openFile(path /* mode */) {
    const text = this.player.storage.getItem(path)
    if (text === null) {
      this.path = null
      this.code = -43
    } else {
      this.path = path
      this.text = text
      this.position = 0
      this.code = 0
    }
  }

  closeFile() {
    if (this.path !== null) {
      this.player.storage.setItem(this.path, this.text)
      this.path = null
    }
  }

  readFile() {
    if (this.path !== null) {
      const text = this.text.slice(this.position)
      this.position = this.text.length
      return text
    } else {
      this.code = -38
    }
  }

  // Writing overwrites from the position on, as in Director:
  writeString(string) {
    if (this.path !== null) {
      const { text, position } = this
      this.text = (
        text.slice(0, position) +
        string +
        text.slice(position + string.length)
      )
      this.position += string.length
    } else {
      this.code = -38
    }
  }

  delete() {
    if (this.path !== null) {
      this.player.storage.removeItem(this.path)
      this.path = null
    } else {
      this.code = -38
    }
  }

  status() {
    return this.code
  }

  error(code) {
    return messages[code] ?? 'Unknown error'
  }

  fileName() {
    return this.path ?? ''
  }

  // Mac file types and Windows filters have no meaning in the browser:
  setFinderInfo() {}

  setFilterMask(mask) {
    this.filterMask = mask
  }
}

// The storage the player keeps files in without a browser, with the methods
// of the browser's Storage:
export function createStorage() {
  const items = new Map()
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key)
  }
}
