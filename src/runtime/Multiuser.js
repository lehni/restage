// Director's Multiuser Xtra, speaking its binary messages over a WebSocket.
// Movies name their server by host and port, which the player maps to the
// address of a WebSocket.
import {
  Color,
  LingoFloat,
  LingoSymbol,
  Point,
  PropList,
  Rect,
  float,
  list,
  point,
  propList,
  rect,
  rgb,
  symbol
} from '../lingo/values.js'
import { readText, writeText } from '../bytes.js'

// Multiuser's error codes and their messages, for those this Xtra reports:
const errors = {
  noConnection: -2147216214,
  connectionRefused: -2147216209,
  noMessage: -2147216213
}

const messages = {
  0: 'No error',
  [errors.noConnection]: 'No current connection',
  [errors.connectionRefused]: 'Connection refused',
  [errors.noMessage]: 'No waiting message'
}

export class Multiuser {
  constructor(player) {
    this.player = player
    this.socket = null
    this.isConnected = false
    this.userID = ''
    this.handlers = []
    this.waiting = []
    this.received = new Uint8Array(0)
  }

  setNetBufferLimits(/* tcpBuffer, maxMessageSize, maxMessages */) {
    return 0
  }

  // Messages go to the handler of their subject and sender, an empty one
  // stands for any. Without an object, the handler is removed:
  setNetMessageHandler(handler, object, subject = '', sender = '') {
    this.handlers = this.handlers.filter(
      other => other.subject !== subject || other.sender !== sender
    )
    if (object) {
      this.handlers.push({ name: handler.name, object, subject, sender })
    }
    return 0
  }

  connectToNetServer(userID, password, host, port, movieID) {
    const socket = this.player.openSocket(this.player.getSocketURL(host, port))
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => {
      socket.send(
        writeMessage('Logon', userID, 'System', list(movieID, userID, password))
      )
    }
    socket.onmessage = event => this.receive(new Uint8Array(event.data))
    socket.onclose = () => {
      if (this.isConnected) {
        this.isConnected = false
        this.addSystemMessage('ConnectionProblem', errors.noConnection)
      } else {
        this.addSystemMessage('ConnectToNetServer', errors.connectionRefused)
      }
      this.socket = null
    }
    this.socket = socket
    this.userID = userID
    return 0
  }

  // The server answers the logon, which tells the movie it's connected:
  receive(bytes) {
    const received = new Uint8Array(this.received.length + bytes.length)
    received.set(this.received)
    received.set(bytes, this.received.length)
    let result
    let offset = 0
    while ((result = readMessage(received.subarray(offset)))) {
      const { message } = result
      offset += result.length
      if (message.subject === 'Logon' && message.senderID === 'System') {
        this.isConnected = message.errorCode === 0
        this.addSystemMessage('ConnectToNetServer', message.errorCode)
      } else {
        this.waiting.push(message)
      }
    }
    this.received = received.slice(offset)
  }

  addSystemMessage(subject, errorCode) {
    this.waiting.push(
      createMessage(subject, 'System', this.userID, undefined, errorCode, 0)
    )
  }

  sendNetMessage(recipient, subject, content) {
    if (this.isConnected) {
      this.socket.send(
        writeMessage(subject, this.userID, recipient, content, 0, 0)
      )
      return 0
    } else {
      return errors.noConnection
    }
  }

  getNumberWaitingNetMessages() {
    return this.waiting.length
  }

  getNetMessage() {
    return (
      this.waiting.shift() ??
      createMessage('', '', '', undefined, errors.noMessage, 0)
    )
  }

  // Hand waiting messages to their handlers, the most specific first:
  checkNetMessages(count = 1) {
    for (const message of this.waiting.splice(0, count)) {
      const handler = this.handlers
        .filter(
          ({ subject, sender }) => (
            (subject === '' || subject === message.subject) &&
            (sender === '' || sender === message.senderID)
          )
        )
        .sort(
          (a, b) => (
            (b.subject !== '') - (a.subject !== '') ||
            (b.sender !== '') - (a.sender !== '')
          )
        )[0]
      if (handler) {
        this.player.callHandler(handler.object, handler.name, message)
      }
    }
    return 0
  }

  getNetErrorString(errorCode) {
    return messages[errorCode] ?? `Error ${errorCode}`
  }
}

// Messages as Lingo receives them:
export function createMessage(
  subject,
  senderID,
  recipient,
  content,
  errorCode,
  timeStamp
) {
  return propList(
    [symbol('errorCode'), errorCode],
    [symbol('recipients'), list(recipient)],
    [symbol('senderID'), senderID],
    [symbol('subject'), subject],
    [symbol('content'), content],
    [symbol('timeStamp'), timeStamp]
  )
}

// Messages start with an id and their length, then have their error code,
// time stamp, subject, sender, recipients and content, big-endian, with
// strings as Latin-1 padded to an even length:
export function writeMessage(
  subject,
  senderID,
  recipient,
  content,
  errorCode = 0,
  timeStamp = 0
) {
  const writer = new Writer()
  writer.writeInt(errorCode)
  writer.writeInt(timeStamp)
  writer.writeString(subject)
  writer.writeString(senderID)
  writer.writeInt(1)
  writer.writeString(recipient)
  writer.writeValue(content)
  const body = writer.toBytes()
  const bytes = new Uint8Array(6 + body.length)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, 0x7200)
  view.setInt32(2, body.length)
  bytes.set(body, 6)
  return bytes
}

// The first message in the bytes and its length, or null until all of it
// has arrived:
export function readMessage(bytes) {
  if (bytes.length >= 6) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    const length = 6 + view.getInt32(2)
    if (bytes.length >= length) {
      const reader = new Reader(bytes.subarray(6, length))
      const errorCode = reader.readInt()
      const timeStamp = reader.readInt()
      const subject = reader.readString()
      const senderID = reader.readString()
      const recipients = list()
      for (let count = reader.readInt(); count > 0; count--) {
        recipients.push(reader.readString())
      }
      const content = reader.readValue()
      const message = createMessage(
        subject,
        senderID,
        '',
        content,
        errorCode,
        timeStamp
      )
      message.setaProp(symbol('recipients'), recipients)
      return { message, length }
    }
  }
  return null
}

class Writer {
  bytes = []

  writeData(length, setter) {
    const view = new DataView(new ArrayBuffer(length))
    setter(view)
    this.bytes.push(...new Uint8Array(view.buffer))
  }

  writeShort(value) {
    this.writeData(2, view => view.setInt16(0, value))
  }

  writeInt(value) {
    this.writeData(4, view => view.setInt32(0, value))
  }

  // Strings go as their MacRoman bytes, as Director keeps them:
  writeString(value) {
    const bytes = writeText(value, '?')
    this.writeInt(bytes.length)
    this.bytes.push(...bytes)
    if (bytes.length % 2) {
      this.bytes.push(0)
    }
  }

  writeValue(value) {
    if (value === undefined || value === null) {
      this.writeShort(0)
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      this.writeShort(1)
      this.writeInt(Number(value))
    } else if (value instanceof LingoSymbol) {
      this.writeShort(2)
      this.writeString(value.name)
    } else if (typeof value === 'string') {
      this.writeShort(3)
      this.writeString(value)
    } else if (value instanceof LingoFloat) {
      this.writeShort(6)
      this.writeData(8, view => view.setFloat64(0, value.value))
    } else if (Array.isArray(value)) {
      this.writeShort(7)
      this.writeInt(value.length)
      for (const item of value) {
        this.writeValue(item)
      }
    } else if (value instanceof Point) {
      this.writeShort(8)
      this.writeValue(value.locH)
      this.writeValue(value.locV)
    } else if (value instanceof Rect) {
      this.writeShort(9)
      for (const name of Rect.names) {
        this.writeValue(value[name])
      }
    } else if (value instanceof PropList) {
      this.writeShort(10)
      this.writeInt(value.entries.length)
      for (const [key, item] of value.entries) {
        this.writeValue(key)
        this.writeValue(item)
      }
    } else if (value instanceof Color) {
      this.writeShort(18)
      this.bytes.push(1, value.red, value.green, value.blue)
    } else {
      throw new Error(`Unsupported Multiuser value: '${value}'.`)
    }
  }

  toBytes() {
    return Uint8Array.from(this.bytes)
  }
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    this.offset = 0
  }

  readData(length, getter) {
    const value = getter(this.view, this.offset)
    this.offset += length
    return value
  }

  readByte() {
    return this.readData(1, (view, offset) => view.getUint8(offset))
  }

  readShort() {
    return this.readData(2, (view, offset) => view.getInt16(offset))
  }

  readInt() {
    return this.readData(4, (view, offset) => view.getInt32(offset))
  }

  readString() {
    const length = this.readInt()
    const bytes = this.bytes.subarray(this.offset, this.offset + length)
    this.offset += length + (length % 2)
    return readText(bytes)
  }

  readValue() {
    const type = this.readShort()
    switch (type) {
      case 0:
        return undefined
      case 1:
        return this.readInt()
      case 2:
        return symbol(this.readString())
      case 3:
        return this.readString()
      case 6:
        return float(
          this.readData(8, (view, offset) => view.getFloat64(offset))
        )
      case 7: {
        const values = list()
        for (let count = this.readInt(); count > 0; count--) {
          values.push(this.readValue())
        }
        return values
      }
      case 8:
        return point(this.readValue(), this.readValue())
      case 9:
        return rect(
          this.readValue(),
          this.readValue(),
          this.readValue(),
          this.readValue()
        )
      case 10: {
        const values = propList()
        for (let count = this.readInt(); count > 0; count--) {
          values.addProp(this.readValue(), this.readValue())
        }
        return values
      }
      case 18: {
        // Palette colours have an index and two bytes we skip:
        if (this.readByte() === 1) {
          return rgb(this.readByte(), this.readByte(), this.readByte())
        } else {
          throw new Error('Unsupported Multiuser value: palette colors.')
        }
      }
      default:
        throw new Error(`Unsupported Multiuser value type: ${type}.`)
    }
  }
}
