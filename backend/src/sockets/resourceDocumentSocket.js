import mongoose from 'mongoose'
import File from '../models/file.js'
import Membership from '../models/Membership.js'
import {
  getCollaboratorColor,
  isValidAwarenessUpdate,
  isEditableTextFile,
  isValidYjsState,
} from '../services/collaborativeDocumentService.js'

const collaboratorsByFile = new Map()

const getRoomName = (fileId) => `resource-doc:${fileId}`

const getCollaborator = (socket, fileId) => {
  const userId = socket.user?.userId || socket.id
  const userName = socket.user?.name || 'Student'
  const usedColors = Array.from(collaboratorsByFile.get(fileId)?.entries() || [])
    .filter(([socketId]) => socketId !== socket.id)
    .map(([, collaborator]) => collaborator.color)
  const color = getCollaboratorColor(userId, usedColors)
  return { userId, userName, color, cursor: null, selection: null }
}

const canAccessDocument = async (socket, fileId, action = 'view') => {
  if (!mongoose.isValidObjectId(fileId) || !mongoose.isValidObjectId(socket.user?.userId)) {
    return null
  }

  const file = await File.findById(fileId)
  if (!file || !isEditableTextFile(file)) return null

  const membership = await Membership.findOne({
    userId: socket.user.userId,
    groupId: file.groupId,
    status: 'active',
  }).select('role').lean()
  if (!membership) return null

  const userId = String(socket.user.userId)
  const isOwner = String(file.uploadedBy) === userId
  const isGroupLeader = ['leader', 'admin'].includes(membership.role)
  const sharedWith = file.sharedWith || []
  const isSharedWithUser = sharedWith.length === 0 ||
    sharedWith.some((sharedUserId) => String(sharedUserId) === userId)
  const permissions = file.permissions || ['view', 'download']
  if (
    !isOwner &&
    !isGroupLeader &&
    (!isSharedWithUser || !permissions.includes(action))
  ) {
    return null
  }

  return file
}

const emitPresence = (io, fileId) => {
  const collaborators = Array.from(collaboratorsByFile.get(fileId)?.values() || [])
  io.to(getRoomName(fileId)).emit('resource-doc:presence', { fileId, collaborators })
}

const leaveDocument = (io, socket, fileId) => {
  const key = String(fileId || '')
  const awarenessClients = socket.data.resourceAwarenessClients?.get(key)
  if (awarenessClients?.size) {
    socket.to(getRoomName(key)).emit('resource-doc:awareness_remove', {
      fileId: key,
      clientIds: Array.from(awarenessClients),
    })
    socket.data.resourceAwarenessClients.delete(key)
  }
  socket.leave(getRoomName(key))
  socket.data.resourceDocumentIds?.delete(key)
  const room = collaboratorsByFile.get(key)
  if (!room) return
  room.delete(socket.id)
  if (room.size === 0) collaboratorsByFile.delete(key)
  emitPresence(io, key)
}

const registerResourceDocumentSocket = (io, socket) => {
  socket.data.resourceDocumentIds = new Set()
  socket.data.resourceAwarenessClients = new Map()

  socket.on('resource-doc:join', async ({ fileId } = {}) => {
    try {
      const file = await canAccessDocument(socket, String(fileId || ''))
      if (!file) {
        socket.emit('resource-doc:error', {
          fileId,
          message: 'You do not have access to edit this group document',
        })
        return
      }

      const key = String(file._id)
      const roomName = getRoomName(key)
      socket.join(roomName)
      socket.data.resourceDocumentIds.add(key)

      if (!collaboratorsByFile.has(key)) collaboratorsByFile.set(key, new Map())
      collaboratorsByFile.get(key).set(socket.id, getCollaborator(socket, key))

      socket.emit('resource-doc:sync', {
        fileId: key,
        yjsState: file.yjsState?.toString('base64') || '',
      })
      emitPresence(io, key)
      socket.to(roomName).emit('resource-doc:awareness_sync_request', { fileId: key })
    } catch (error) {
      console.error('Resource document socket join error:', error)
      socket.emit('resource-doc:error', {
        fileId,
        message: 'Unable to join this collaborative document',
      })
    }
  })

  socket.on('resource-doc:leave', ({ fileId } = {}) => {
    leaveDocument(io, socket, fileId)
  })

  socket.on('resource-doc:update', async ({ fileId, update } = {}) => {
    const key = String(fileId || '')
    if (
      !socket.data.resourceDocumentIds.has(key) ||
      typeof update !== 'string' ||
      update.length > 2 * 1024 * 1024 ||
      !isValidYjsState(update)
    ) {
      return
    }

    try {
      const file = await canAccessDocument(socket, key, 'update')
      if (!file) {
        socket.emit('resource-doc:error', {
          fileId: key,
          message: 'You do not have permission to edit this resource',
        })
        return
      }
    } catch (error) {
      console.error('Resource document socket update authorization error:', error)
      socket.emit('resource-doc:error', {
        fileId: key,
        message: 'Unable to verify permission to edit this document',
      })
      return
    }

    socket.to(getRoomName(key)).emit('resource-doc:update', {
      fileId: key,
      update,
      userId: socket.user?.userId,
      userName: socket.user?.name || 'Student',
    })
  })

  socket.on('resource-doc:cursor', ({ fileId, cursor, selection } = {}) => {
    const key = String(fileId || '')
    if (!socket.data.resourceDocumentIds.has(key)) return

    const collaborator = collaboratorsByFile.get(key)?.get(socket.id)
    if (collaborator) {
      collaborator.cursor = Number.isInteger(cursor) ? cursor : null
      collaborator.selection = Number.isInteger(selection) ? selection : null
    }
    socket.to(getRoomName(key)).emit('resource-doc:cursor', {
      fileId: key,
      userId: socket.user?.userId,
      userName: socket.user?.name || 'Student',
      cursor: Number.isInteger(cursor) ? cursor : null,
      selection: Number.isInteger(selection) ? selection : null,
    })
  })

  socket.on('resource-doc:awareness', ({ fileId, clientId, update } = {}) => {
    const key = String(fileId || '')
    if (
      !socket.data.resourceDocumentIds.has(key) ||
      !Number.isInteger(clientId) ||
      !isValidAwarenessUpdate(update)
    ) {
      return
    }

    if (!socket.data.resourceAwarenessClients.has(key)) {
      socket.data.resourceAwarenessClients.set(key, new Set())
    }
    socket.data.resourceAwarenessClients.get(key).add(clientId)
    socket.to(getRoomName(key)).emit('resource-doc:awareness_update', {
      fileId: key,
      update,
    })
  })

  socket.on('disconnecting', () => {
    for (const fileId of socket.data.resourceDocumentIds) {
      leaveDocument(io, socket, fileId)
    }
  })
}

export default registerResourceDocumentSocket
