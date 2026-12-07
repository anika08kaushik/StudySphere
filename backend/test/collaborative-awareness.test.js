import assert from 'node:assert/strict'
import test from 'node:test'
import registerNotesSocket from '../src/sockets/notesSocket.js'
import registerResourceDocumentSocket from '../src/sockets/resourceDocumentSocket.js'

const createSocket = () => {
  const handlers = new Map()
  const broadcasts = []
  const socket = {
    id: 'socket-a',
    user: { userId: 'user-a', name: 'Student A' },
    data: {},
    on: (event, handler) => handlers.set(event, handler),
    emit: (event, payload) => broadcasts.push({ event, payload }),
    join: () => {},
    leave: () => {},
    to: (room) => ({
      emit: (event, payload) => broadcasts.push({ room, event, payload }),
    }),
  }

  return { socket, handlers, broadcasts }
}

test('note awareness updates relay independently of cursor events', async () => {
  const { socket, handlers, broadcasts } = createSocket()
  const io = { to: () => ({ emit: () => {} }) }
  registerNotesSocket(io, socket)

  assert.equal(handlers.has('note:awareness'), true)
  await handlers.get('note:join')({ noteId: 'note-group-default' })
  handlers.get('note:awareness')({
    noteId: 'note-group-default',
    clientId: 123,
    update: 'AQID',
  })

  assert.equal(
    broadcasts.some(({ event }) => event === 'note:awareness_update'),
    true
  )
})

test('resource awareness updates relay independently of cursor events', () => {
  const { socket, handlers, broadcasts } = createSocket()
  const io = { to: () => ({ emit: () => {} }) }
  registerResourceDocumentSocket(io, socket)
  socket.data.resourceDocumentIds.add('file-a')

  assert.equal(handlers.has('resource-doc:awareness'), true)
  handlers.get('resource-doc:awareness')({
    fileId: 'file-a',
    clientId: 456,
    update: 'AQID',
  })

  assert.equal(
    broadcasts.some(({ event }) => event === 'resource-doc:awareness_update'),
    true
  )
})
