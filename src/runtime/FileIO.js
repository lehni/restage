import { writeText } from '../bytes.js'

// Director's FileIO Xtra. Files under `the moviePath` live in the player's
// storage, which is the browser's localStorage in the player page. Others are
// the user's: kept in memory, handed to the player's `saveFile` when written
// and closed, and read from the player's `openFile`, a file picker.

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
    this.isChanged = false
    this.code = 0
  }

  // The user's file dialog, which saves to the name it offers:
  displaySave(/* title, */ _, name) {
    return name
  }

  // The user's open dialog, which the handler waits for. Returns the name of
  // the picked file, which reads the file, or nothing when cancelled:
  *displayOpen() {
    const { player } = this
    let file
    let isSettled = false
    player.openFile(this.filterMask).then(
      result => {
        file = result
        isSettled = true
      },
      () => {
        isSettled = true
      }
    )
    while (!isSettled) {
      yield
    }
    if (file) {
      player.userFiles.setItem(file.name, file.text)
      return file.name
    } else {
      return ''
    }
  }

  createFile(path) {
    const storage = this.getStorage(path)
    if (storage.getItem(path) === null) {
      storage.setItem(path, '')
      this.code = 0
    } else {
      this.code = -48
    }
  }

  // Modes: 0 to read and write, 1 to read, 2 to write:
  openFile(path /* mode */) {
    const text = this.getStorage(path).getItem(path)
    if (text === null) {
      this.path = null
      this.code = -43
    } else {
      this.path = path
      this.text = text
      this.position = 0
      this.isChanged = false
      this.code = 0
    }
  }

  closeFile() {
    const { path, text, player } = this
    if (path !== null) {
      this.getStorage(path).setItem(path, text)
      if (this.isChanged && !this.isStored(path)) {
        player.saveFile(path, writeText(text))
      }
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
      this.isChanged = true
    } else {
      this.code = -38
    }
  }

  delete() {
    if (this.path !== null) {
      this.getStorage(this.path).removeItem(this.path)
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

  isStored(path) {
    return path.startsWith(this.player.moviePath)
  }

  getStorage(path) {
    return this.isStored(path) ? this.player.storage : this.player.userFiles
  }
}

// The storage the player keeps files in without a browser, with the methods
// of the browser's Storage:
export function createStorage() {
  const items = new Map()
  return {
    get length() {
      return items.size
    },
    key: index => [...items.keys()][index] ?? null,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key)
  }
}
