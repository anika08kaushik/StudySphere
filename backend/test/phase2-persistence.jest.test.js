import { describe, expect, it, jest } from '@jest/globals'
import express from 'express'
import mongoose from 'mongoose'
import Membership from '../src/models/Membership.js'
import Message from '../src/models/Message.js'
import StudyGroup from '../src/models/StudyGroup.js'
import { getActivities } from '../src/controllers/activityController.js'
import { getGroupMembers } from '../src/controllers/groupController.js'
import { getMessages } from '../src/controllers/messageController.js'
import { getNotes } from '../src/controllers/noteController.js'
import { getNotifications } from '../src/controllers/notificationController.js'
import messageRoutes from '../src/routes/messageRoutes.js'
import noteRoutes from '../src/routes/noteRoutes.js'
import registerChatSocket from '../src/sockets/chatSocket.js'
import registerNotesSocket from '../src/sockets/notesSocket.js'
import { registerFocusSocket } from '../src/sockets/focusSocket.js'

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code
    return this
  },
  json(body) {
    this.body = body
    return this
  },
})

describe('database-backed data endpoints', () => {
  const userId = new mongoose.Types.ObjectId().toString()
  const groupId = new mongoose.Types.ObjectId().toString()

  it('reports unavailable data instead of returning demo activities', async () => {
    const response = createResponse()

    await getActivities({ query: { groupId }, user: { userId } }, response)

    expect(response.statusCode).toBe(503)
    expect(response.body.success).toBe(false)
  })

  it('reports unavailable data instead of returning demo notifications', async () => {
    const response = createResponse()

    await getNotifications({ user: { userId } }, response)

    expect(response.statusCode).toBe(503)
    expect(response.body.success).toBe(false)
  })

  it('reports unavailable data instead of returning demo chat messages', async () => {
    const response = createResponse()

    await getMessages({ params: { groupId }, user: { userId } }, response)

    expect(response.statusCode).toBe(503)
    expect(response.body.success).toBe(false)
  })

  it('reports unavailable data instead of returning demo notes', async () => {
    const response = createResponse()

    await getNotes({ params: { groupId }, user: { userId } }, response)

    expect(response.statusCode).toBe(503)
    expect(response.body.success).toBe(false)
  })

  it('rejects the legacy g1 demo group ID', async () => {
    const response = createResponse()

    await getGroupMembers({ params: { id: 'g1' }, user: { userId } }, response)

    expect(response.statusCode).toBe(400)
    expect(response.body.success).toBe(false)
  })

  it('keeps auth routes reachable while chat and note endpoints remain protected', async () => {
    const app = express()
    app.use('/api', messageRoutes)
    app.use('/api', noteRoutes)
    app.post('/api/auth/login', (_request, response) => response.sendStatus(204))

    const server = app.listen(0, '127.0.0.1')
    await new Promise((resolve) => server.once('listening', resolve))
    const { port } = server.address()

    try {
      const loginResponse = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: 'POST' })
      const messagesResponse = await fetch(`http://127.0.0.1:${port}/api/groups/${groupId}/messages`)
      const notesResponse = await fetch(`http://127.0.0.1:${port}/api/notes/${groupId}`)

      expect(loginResponse.status).toBe(204)
      expect(messagesResponse.status).toBe(401)
      expect(notesResponse.status).toBe(401)
    } finally {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
  })

  it('rejects note socket joins when MongoDB is unavailable, including in development', async () => {
    const handlers = new Map()
    const socket = {
      data: {},
      user: { userId },
      on: (event, handler) => handlers.set(event, handler),
      emit: jest.fn(),
      join: jest.fn(),
      leave: jest.fn(),
      to: () => ({ emit: jest.fn() }),
    }

    registerNotesSocket({ to: () => ({ emit: jest.fn() }) }, socket)
    await handlers.get('note:join')({ noteId: new mongoose.Types.ObjectId().toString() })

    expect(socket.emit).toHaveBeenCalledWith(
      'note:error',
      expect.objectContaining({ message: 'You do not have access to this note' }),
    )
    expect(socket.join).not.toHaveBeenCalled()
  })

  it('authorizes focus group joins and gates timer updates on an authorized room', async () => {
    const handlers = new Map()
    const io = { to: jest.fn(() => ({ emit: jest.fn() })) }
    const socket = {
      data: {},
      user: { userId },
      on: (event, handler) => handlers.set(event, handler),
      emit: jest.fn(),
      join: jest.fn(),
      leave: jest.fn(),
    }

    registerFocusSocket(io, socket)
    await handlers.get('focus:join')({ groupId })
    expect(socket.join).not.toHaveBeenCalled()
    expect(socket.emit).toHaveBeenCalledWith(
      'focus:error',
      expect.objectContaining({ message: 'Focus room data is temporarily unavailable' }),
    )

    await handlers.get('focus:join')({ groupId: 'campus_lounge' })
    expect(socket.join).toHaveBeenCalledWith('focus:campus_lounge')

    io.to.mockClear()
    handlers.get('focus:timer_action')({
      groupId: new mongoose.Types.ObjectId().toString(),
      action: 'start',
      mode: 'FOCUS',
      remainingSeconds: 100,
    })
    expect(io.to).not.toHaveBeenCalled()
  })

  it('rejects unauthorized chat socket edits and deletes', async () => {
    const originalReadyState = mongoose.connection.readyState
    const originalGroupFindById = StudyGroup.findById
    const originalMembershipFindOne = Membership.findOne
    const originalMessageFindOne = Message.findOne
    const otherUserId = new mongoose.Types.ObjectId().toString()
    const messageId = new mongoose.Types.ObjectId().toString()
    const handlers = new Map()
    const io = { to: jest.fn(() => ({ emit: jest.fn() })) }
    const socket = {
      id: 'chat-socket-test',
      data: {},
      rooms: new Set([groupId]),
      user: { userId, name: 'Member' },
      on: (event, handler) => handlers.set(event, handler),
      emit: jest.fn(),
      join: jest.fn(),
      leave: jest.fn(),
      to: jest.fn(() => ({ emit: jest.fn() })),
    }

    mongoose.connection.readyState = 1
    StudyGroup.findById = () => ({
      select() {
        return this
      },
      lean: async () => ({ name: 'Test Group' }),
    })
    Membership.findOne = (query) => ({
      select() {
        return this
      },
      lean: async () => (query.role ? null : { _id: new mongoose.Types.ObjectId() }),
    })
    Message.findOne = () => ({
      select() {
        return this
      },
      lean: async () => ({ senderId: otherUserId }),
    })

    try {
      registerChatSocket(io, socket)
      await handlers.get('message:edit')({ groupId, messageId, content: 'unauthorized edit' })
      await handlers.get('message:delete')({ groupId, messageId })

      expect(io.to).not.toHaveBeenCalled()
      expect(socket.emit).toHaveBeenCalledWith(
        'chat:error',
        expect.objectContaining({ message: 'You can only edit your own messages' }),
      )
      expect(socket.emit).toHaveBeenCalledWith(
        'chat:error',
        expect.objectContaining({ message: 'You do not have permission to delete this message' }),
      )
    } finally {
      mongoose.connection.readyState = originalReadyState
      StudyGroup.findById = originalGroupFindById
      Membership.findOne = originalMembershipFindOne
      Message.findOne = originalMessageFindOne
    }
  })
})
