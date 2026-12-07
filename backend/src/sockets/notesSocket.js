import mongoose from 'mongoose'
import Membership from '../models/Membership.js'
import Note from '../models/Note.js'
import {
  getCollaboratorColor,
  isValidAwarenessUpdate,
  isValidYjsState,
} from '../services/collaborativeDocumentService.js'

const noteCollaborators = new Map()

const getRoomName = (noteId) => `note:${noteId}`

const getCollaboratorInfo = (socket, noteId) => {
  const userId = socket.user?.userId || socket.id
  const userName = socket.user?.name || 'Student'
  const usedColors = Array.from(noteCollaborators.get(noteId)?.entries() || [])
    .filter(([socketId]) => socketId !== socket.id)
    .map(([, collaborator]) => collaborator.color)

  return {
    userId,
    userName,
    color: getCollaboratorColor(userId, usedColors),
    cursor: null,
    selection: null,
    status: 'active',
  }
}

const getNoteAccess = async (socket, noteId) => {
  if (mongoose.connection.readyState !== 1 || !mongoose.isValidObjectId(noteId)) {
    return process.env.NODE_ENV === 'production' ? null : { canView: true, canEdit: true }
  }

  if (!mongoose.isValidObjectId(socket.user?.userId)) return null
  const note = await Note.findById(noteId).select('groupId author permissions').lean()
  if (!note) return null

  const membership = await Membership.findOne({
    userId: socket.user.userId,
    groupId: note.groupId,
    status: 'active',
  }).select('_id').lean()
  if (!membership) return null

  const userId = String(socket.user.userId)
  const ownerId = String(note.permissions?.owner || note.author || '')
  const editors = (note.permissions?.editors || []).map(String)
  const viewers = (note.permissions?.viewers || []).map(String)
  const canEdit = userId === ownerId ||
    editors.includes(userId) ||
    (!viewers.includes(userId) && note.permissions?.defaultAccess === 'editor')

  return {
    canView: canEdit || viewers.includes(userId) || note.permissions?.defaultAccess === 'viewer',
    canEdit,
  }
}

const broadcastPresence = (io, noteId) => {
  const collaborators = Array.from(noteCollaborators.get(noteId)?.values() || [])
  io.to(getRoomName(noteId)).emit('note:presence_update', { noteId, collaborators })
}

const leaveNote = (io, socket, noteId) => {
  const key = String(noteId || '')
  const awarenessClients = socket.data.noteAwarenessClients?.get(key)
  if (awarenessClients?.size) {
    socket.to(getRoomName(key)).emit('note:awareness_remove', {
      noteId: key,
      clientIds: Array.from(awarenessClients),
    })
    socket.data.noteAwarenessClients.delete(key)
  }
  socket.leave(getRoomName(key))
  socket.data.noteAccess?.delete(key)
  const room = noteCollaborators.get(key)
  if (!room) return
  room.delete(socket.id)
  if (room.size === 0) noteCollaborators.delete(key)
  broadcastPresence(io, key)
}

const registerNotesSocket = (io, socket) => {
  socket.data.noteAccess = new Map()
  socket.data.noteAwarenessClients = new Map()

  socket.on('note:join', async ({ noteId } = {}) => {
    const key = String(noteId || '')
    try {
      const access = await getNoteAccess(socket, key)
      if (!access?.canView) {
        socket.emit('note:error', { noteId: key, message: 'You do not have access to this note' })
        return
      }

      socket.data.noteAccess.set(key, access)
      socket.join(getRoomName(key))
      if (!noteCollaborators.has(key)) noteCollaborators.set(key, new Map())
      noteCollaborators.get(key).set(socket.id, getCollaboratorInfo(socket, key))
      broadcastPresence(io, key)
      socket.to(getRoomName(key)).emit('note:awareness_sync_request', { noteId: key })
    } catch (error) {
      console.error('Note socket join error:', error)
      socket.emit('note:error', { noteId: key, message: 'Unable to join this note' })
    }
  })

  socket.on('note:leave', ({ noteId } = {}) => {
    leaveNote(io, socket, noteId)
  })

  socket.on('note:change', ({ noteId, content, update, cursor, title } = {}) => {
    const key = String(noteId || '')
    if (!socket.data.noteAccess.get(key)?.canEdit) return
    if (
      update !== undefined &&
      (typeof update !== 'string' || update.length > 2 * 1024 * 1024 || !isValidYjsState(update))
    ) {
      return
    }

    socket.to(getRoomName(key)).emit('note:remote_change', {
      noteId: key,
      content,
      update,
      cursor,
      title,
      userId: socket.user?.userId || socket.id,
      userName: socket.user?.name || 'Student',
    })
  })

  socket.on('note:cursor', ({ noteId, cursor, selection } = {}) => {
    const key = String(noteId || '')
    if (!socket.data.noteAccess.has(key)) return

    const collaborator = noteCollaborators.get(key)?.get(socket.id)
    if (collaborator) {
      collaborator.cursor = Number.isInteger(cursor) ? cursor : null
      collaborator.selection = Number.isInteger(selection) ? selection : null
    }
    socket.to(getRoomName(key)).emit('note:cursor_update', {
      noteId: key,
      userId: socket.user?.userId || socket.id,
      userName: socket.user?.name || 'Student',
      cursor: Number.isInteger(cursor) ? cursor : null,
      selection: Number.isInteger(selection) ? selection : null,
    })
  })

  socket.on('note:awareness', ({ noteId, clientId, update } = {}) => {
    const key = String(noteId || '')
    if (
      !socket.data.noteAccess.has(key) ||
      !Number.isInteger(clientId) ||
      !isValidAwarenessUpdate(update)
    ) {
      return
    }

    if (!socket.data.noteAwarenessClients.has(key)) {
      socket.data.noteAwarenessClients.set(key, new Set())
    }
    socket.data.noteAwarenessClients.get(key).add(clientId)
    socket.to(getRoomName(key)).emit('note:awareness_update', {
      noteId: key,
      update,
    })
  })

  socket.on('note:comment_new', ({ noteId, comment } = {}) => {
    const key = String(noteId || '')
    if (!socket.data.noteAccess.has(key)) return
    io.to(getRoomName(key)).emit('note:comment_broadcast', { noteId: key, comment })
  })

  socket.on('note:version_update', ({
    noteId,
    action,
    version,
    content,
    yjsState,
    title,
    editorFormatVersion,
  } = {}) => {
    const key = String(noteId || '')
    if (!socket.data.noteAccess.get(key)?.canEdit) return
    if (yjsState !== null && yjsState !== undefined && !isValidYjsState(yjsState)) return
    io.to(getRoomName(key)).emit('note:version_synced', {
      noteId: key,
      action,
      version,
      content,
      yjsState,
      title,
      editorFormatVersion,
      modifiedByName: socket.user?.name || 'Student',
    })
  })

  socket.on('disconnecting', () => {
    for (const noteId of socket.data.noteAccess.keys()) {
      leaveNote(io, socket, noteId)
    }
  })
}

export default registerNotesSocket
