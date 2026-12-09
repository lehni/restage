import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Movie } from '../src/Movie.js'
import { Player } from '../src/runtime/Player.js'
import { readMessage, writeMessage } from '../src/runtime/Multiuser.js'
import {
  float,
  list,
  point,
  propList,
  rect,
  rgb,
  string,
  symbol
} from '../src/lingo/values.js'
import { readTestMovie } from './helpers/movies.js'

// The socket stands in for the browser's WebSocket, which tests can't reach a
// Multiuser server with. Its server side reads what the Xtra sends, and sends
// it messages in parts, as servers do:
function createSocket(url) {
  const socket = {
    url,
    sent: [],
    send: bytes => socket.sent.push(...readMessages(bytes)),
    close: () => socket.onclose?.(),
    receive(...args) {
      const bytes = writeMessage(...args)
      for (const part of [bytes.subarray(0, 10), bytes.subarray(10)]) {
        socket.onmessage({ data: part.slice().buffer })
      }
    }
  }
  return socket
}

function readMessages(bytes) {
  const messages = []
  let rest = new Uint8Array(bytes)
  let result
  while ((result = readMessage(rest))) {
    messages.push(result.message)
    rest = rest.subarray(result.length)
  }
  return messages
}

async function connect({ hosts = {} } = {}) {
  let socket = null
  const player = await Player.load(new Movie(readTestMovie('basic')), {
    hosts,
    openSocket: url => (socket = createSocket(url))
  })
  const { newObject, xtra } = player.lingo
  const connection = newObject(xtra('multiuser'))
  const received = []
  const handlers = {
    defaultHandler: message => received.push(['default', message]),
    modifyObject: message => received.push(['modify', message])
  }
  connection.setNetMessageHandler(symbol('defaultHandler'), handlers, '', '', 1)
  connection.setNetMessageHandler(
    symbol('modifyObject'),
    handlers,
    'modify',
    '*',
    1
  )
  connection.connectToNetServer('*', '*', 'www.vectorama.org', 1626, '*')
  socket.onopen()
  const checkMessages = () => {
    connection.checkNetMessages(connection.getNumberWaitingNetMessages())
    return received.splice(0)
  }
  return { connection, socket, checkMessages }
}

test('writes and reads Multiuser messages with all their values', () => {
  const content = list(
    1,
    float(2.5),
    'täxt',
    symbol('name'),
    point(3, -4),
    rect(1, 2, 3, 4),
    rgb(10, 20, 30),
    propList([symbol('key'), list(1, 2)]),
    undefined
  )
  const bytes = writeMessage('create', 'anna', '*', content, 0, 7)
  const { message, length } = readMessage(bytes)
  assert.equal(length, bytes.length)
  assert.deepEqual(
    [message.subject, message.senderID, [...message.recipients]],
    ['create', 'anna', ['*']]
  )
  assert.equal(
    string(message.content),
    `[1, 2.5000, "täxt", #name, point(3, -4), rect(1, 2, 3, 4), rgb(10, 20, 30), [#key: [1, 2]], <Void>]`
  )
})

test('writes messages in the format of the Multiuser Xtra', () => {
  // prettier-ignore
  assert.deepEqual([...writeMessage('login', '*', '_', 7, 0, 0)], [
    0x72, 0x00, 0, 0, 0, 40,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 5, ...Buffer.from('login'), 0,
    0, 0, 0, 1, 0x2a, 0,
    0, 0, 0, 1,
    0, 0, 0, 1, 0x5f, 0,
    0, 1, 0, 0, 0, 7
  ])
})

test('sends strings as their MacRoman bytes, as the Xtra did on the Mac', () => {
  const bytes = writeMessage('message', '*', '*', 'üß', 0, 0)
  // The content comes last, after its length:
  assert.deepEqual([...bytes.subarray(-2)], [0x9f, 0xa7])
  assert.equal(readMessage(bytes).message.content, 'üß')
})

test('waits for messages that arrive in parts', () => {
  const bytes = writeMessage('status', '*', '*', undefined, 0, 0)
  assert.equal(readMessage(bytes.subarray(0, bytes.length - 1)), null)
})

test('logs on to the server of mapped hosts', async () => {
  const { socket, checkMessages } = await connect({
    hosts: { 'www.vectorama.org': 'http://localhost:8091' }
  })
  assert.equal(socket.url, 'ws://localhost:8091/')
  const [logon] = socket.sent
  assert.deepEqual(
    [logon.subject, logon.senderID, [...logon.recipients]],
    ['Logon', '*', ['System']]
  )
  socket.receive('Logon', 'System', '*', '*', 0, 1)
  const [[handler, message]] = checkMessages()
  assert.deepEqual(
    [handler, message.senderID, message.subject, message.errorCode],
    ['default', 'System', 'ConnectToNetServer', 0]
  )
})

test('connects to the hosts and ports of servers without mapping', async () => {
  const { socket } = await connect()
  assert.equal(socket.url, 'ws://www.vectorama.org:1626/')
})

test('sends messages from its user', async () => {
  const { connection, socket } = await connect()
  socket.receive('Logon', 'System', '*', '*', 0, 1)
  assert.equal(
    connection.sendNetMessage('*', 'modify', list(1, 1, point(30, 40))),
    0
  )
  const message = socket.sent.at(-1)
  assert.deepEqual(
    [message.subject, message.senderID, string(message.content)],
    ['modify', '*', '[1, 1, point(30, 40)]']
  )
})

test('hands messages to the handlers of their subject and sender', async () => {
  const { socket, checkMessages } = await connect()
  socket.receive('Logon', 'System', '*', '*', 0, 1)
  socket.receive('modify', '*', '*', list(1, 1, point(30, 40)), 0, 1)
  socket.receive('login', '*', '*', list('anna'), 0, 1)
  assert.deepEqual(
    checkMessages().map(([handler, message]) => [handler, message.subject]),
    [
      ['default', 'ConnectToNetServer'],
      ['modify', 'modify'],
      ['default', 'login']
    ]
  )
})

test('handles only as many messages as it is told to', async () => {
  const { connection, socket } = await connect()
  socket.receive('Logon', 'System', '*', '*', 0, 1)
  socket.receive('status', '*', '*', undefined, 0, 1)
  assert.equal(connection.getNumberWaitingNetMessages(), 2)
  connection.checkNetMessages(1)
  assert.equal(connection.getNumberWaitingNetMessages(), 1)
})

test('tells about connections that are lost', async () => {
  const { connection, socket, checkMessages } = await connect()
  socket.receive('Logon', 'System', '*', '*', 0, 1)
  checkMessages()
  socket.onclose()
  const [[, message]] = checkMessages()
  assert.deepEqual(
    [message.senderID, message.subject],
    ['System', 'ConnectionProblem']
  )
  assert.notEqual(message.errorCode, 0)
  assert.equal(
    connection.getNetErrorString(message.errorCode),
    'No current connection'
  )
  assert.notEqual(connection.sendNetMessage('*', 'status', undefined), 0)
})
