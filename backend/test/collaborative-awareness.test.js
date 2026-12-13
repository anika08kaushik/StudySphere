import assert from 'node:assert/strict'
import test from 'node:test'
import mongoose from 'mongoose'
import File from '../src/models/file.js'
import Membership from '../src/models/Membership.js'
import Note from '../src/models/Note.js'
import registerNotesSocket from '../src/sockets/notesSocket.js'
import registerResourceDocumentSocket from '../src/sockets/resourceDocumentSocket.js'
import { mergeDocumentState } from '../src/services/collaborativeDocumentService.js'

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

test('note awareness updates relay independently of cursor events after access is verified', async () => {
  const originalReadyState = mongoose.connection.readyState
  const originalFindById = Note.findById
  const originalMembershipFindOne = Membership.findOne
  const userId = new mongoose.Types.ObjectId().toString()
  const noteId = new mongoose.Types.ObjectId().toString()
  const groupId = new mongoose.Types.ObjectId()
  const note = {
    _id: noteId,
    groupId,
    author: userId,
    permissions: { owner: userId, defaultAccess: 'editor', editors: [], viewers: [] },
  }
  mongoose.connection.readyState = 1
  Note.findById = () => ({
    select() {
      return this
    },
    lean: async () => note,
  })
  Membership.findOne = () => ({
    select() {
      return this
    },
    lean: async () => ({ _id: new mongoose.Types.ObjectId() }),
  })

  const { socket, handlers, broadcasts } = createSocket()
  socket.user = { userId, name: 'Student A' }
  const io = { to: () => ({ emit: () => {} }) }

  try {
    registerNotesSocket(io, socket)

    assert.equal(handlers.has('note:awareness'), true)
    await handlers.get('note:join')({ noteId })
    handlers.get('note:awareness')({
      noteId,
      clientId: 123,
      update: 'AQID',
    })

    assert.equal(
      broadcasts.some(({ event }) => event === 'note:awareness_update'),
      true
    )
    handlers.get('disconnecting')()
  } finally {
    mongoose.connection.readyState = originalReadyState
    Note.findById = originalFindById
    Membership.findOne = originalMembershipFindOne
  }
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

test('resource document socket rechecks edit permission before relaying updates', async () => {
  const originalFindById = File.findById
  const originalMembershipFindOne = Membership.findOne
  const userId = new mongoose.Types.ObjectId().toString()
  const fileId = new mongoose.Types.ObjectId().toString()
  const file = {
    _id: fileId,
    groupId: new mongoose.Types.ObjectId(),
    uploadedBy: new mongoose.Types.ObjectId(),
    originalName: 'study.md',
    mimeType: 'text/markdown',
    sharedWith: [userId],
    permissions: ['view'],
  }
  const update = mergeDocumentState(null, null, 'edited').state.toString('base64')

  File.findById = async () => file
  Membership.findOne = () => ({
    select() {
      return this
    },
    lean: async () => ({ role: 'member' }),
  })

  try {
    const { socket, handlers, broadcasts } = createSocket()
    socket.user = { userId, name: 'Viewer' }
    const io = { to: () => ({ emit: () => {} }) }
    registerResourceDocumentSocket(io, socket)

    await handlers.get('resource-doc:join')({ fileId })
    await handlers.get('resource-doc:update')({ fileId, update })
    assert.equal(
      broadcasts.some(({ event }) => event === 'resource-doc:update'),
      false,
    )

    file.permissions.push('update')
    await handlers.get('resource-doc:update')({ fileId, update })
    assert.equal(
      broadcasts.some(({ event }) => event === 'resource-doc:update'),
      true,
    )

    handlers.get('disconnecting')()
  } finally {
    File.findById = originalFindById
    Membership.findOne = originalMembershipFindOne
  }
})
