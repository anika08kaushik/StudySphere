import mongoose from 'mongoose'
import Note from '../models/Note.js'
import Membership from '../models/Membership.js'
import User from '../models/User.js'
import { createNotification } from '../services/notificationService.js'
import { createActivity } from '../services/activityService.js'
import {
  isValidYjsState,
  mergeDocumentState,
  withDocumentLock,
} from '../services/collaborativeDocumentService.js'

const resolveUserName = async (userId, fallbackName = 'Student') => {
  if (fallbackName && fallbackName !== 'Student') return fallbackName
  if (mongoose.connection.readyState === 1 && mongoose.isValidObjectId(userId)) {
    const userDoc = await User.findById(userId).select('name').lean()
    if (userDoc?.name) return userDoc.name
  }
  return fallbackName || 'Student'
}

// Helper to check user permission on note
const checkNotePermission = (note, userId, action = 'edit') => {
  if (!mongoose.isValidObjectId(userId)) return false
  const uid = String(userId)
  const ownerId = String(note.permissions?.owner || note.author || '')
  if (uid === ownerId) return true

  if (action === 'delete' || action === 'permission') {
    return uid === ownerId
  }

  // Edit action
  const editors = (note.permissions?.editors || []).map(String)
  if (editors.includes(uid)) return true
  const viewers = (note.permissions?.viewers || []).map(String)
  if (viewers.includes(uid)) return false
  if (note.permissions?.defaultAccess === 'editor') return true

  return false
}

const isActiveGroupMember = async (groupId, userId) => {
  if (!mongoose.isValidObjectId(groupId) || !mongoose.isValidObjectId(userId)) return false
  return Boolean(await Membership.exists({
    groupId,
    userId,
    status: 'active',
  }))
}

const serializeNote = (note) => {
  const data = typeof note.toObject === 'function' ? note.toObject() : { ...note }
  data.yjsState = note.yjsState?.length ? note.yjsState.toString('base64') : ''
  return data
}

const ensureDatabase = (response) => {
  if (mongoose.connection.readyState === 1) return true
  response.status(503).json({ success: false, message: 'Note data is temporarily unavailable' })
  return false
}

export const getNotes = async (request, response) => {
  try {
    const { groupId } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(groupId)) {
      return response.status(400).json({ success: false, message: 'Invalid group ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    if (!await isActiveGroupMember(groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to view notes' })
    }

    const notes = await Note.find({ groupId })
      .select('title author authorName updatedAt permissions')
      .sort({ updatedAt: -1 })

    response.status(200).json({ success: true, data: notes })
  } catch (error) {
    console.error('Get notes error:', error)
    response.status(500).json({ success: false, message: 'Failed to fetch notes' })
  }
}

const getNoteByIdOperation = async (request, response) => {
  try {
    const { noteId } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const note = await Note.findById(noteId)
    if (!note) {
      return response.status(404).json({ success: false, message: 'Note not found' })
    }

    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to view this note' })
    }

    if (!note.yjsState?.length) {
      note.yjsState = mergeDocumentState(null, null, note.content || '').state
      await note.save()
    }

    response.status(200).json({ success: true, data: serializeNote(note) })
  } catch (error) {
    console.error('Get note error:', error)
    response.status(500).json({ success: false, message: 'Failed to fetch note' })
  }
}

export const getNoteById = (request, response) =>
  withDocumentLock(`note:${request.params.noteId}`, () =>
    getNoteByIdOperation(request, response)
  )

export const createNote = async (request, response) => {
  try {
    const { groupId } = request.params
    const { title, content } = request.body
    const userId = request.user?.userId

    if (!mongoose.isValidObjectId(groupId)) {
      return response.status(400).json({ success: false, message: 'Invalid group ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (typeof title !== 'string' || !title.trim()) {
      return response.status(400).json({ success: false, message: 'Title is required' })
    }
    if (!ensureDatabase(response)) return
    if (!await isActiveGroupMember(groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to create notes' })
    }
    const userName = await resolveUserName(userId, request.user?.name)

    const note = await Note.create({
      groupId,
      title: title.trim(),
      content: content || '',
      author: userId,
      authorName: userName,
      permissions: {
        owner: userId,
        defaultAccess: 'editor',
      },
      versions: [
        {
          version: 'v1.0',
          title: title.trim(),
          content: content || '',
          summary: 'Initial note creation',
          modifiedBy: userId,
          modifiedByName: userName,
        },
      ],
    })

    createActivity({
      userId,
      userName,
      groupId,
      type: 'note',
      action: `created note "${title.trim()}"`,
      target: 'Collaborative Notes',
    })

    response.status(201).json({ success: true, data: note })
  } catch (error) {
    console.error('Create note error:', error)
    response.status(500).json({ success: false, message: 'Failed to create note' })
  }
}

const updateNoteOperation = async (request, response) => {
  try {
    const { noteId } = request.params
    const {
      title,
      content,
      yjsState,
      editorFormatVersion,
      migrateEditor = false,
    } = request.body
    const userId = request.user?.userId

    if (
      migrateEditor === true &&
      (
        editorFormatVersion !== 2 ||
        typeof content !== 'string' ||
        !isValidYjsState(yjsState)
      )
    ) {
      return response.status(400).json({ success: false, message: 'A valid rich-text document state is required' })
    }

    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })

    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to edit this note' })
    }

    if (!checkNotePermission(note, userId, 'edit')) {
      return response.status(403).json({ success: false, message: 'You only have view access for this note' })
    }

    if (migrateEditor === true && editorFormatVersion === 2) {
      if (note.editorFormatVersion >= 2) {
        return response.status(200).json({ success: true, data: serializeNote(note) })
      }
      if (typeof content !== 'string') {
        return response.status(400).json({ success: false, message: 'Markdown content is required to initialize the rich-text editor' })
      }
      note.yjsState = Buffer.from(yjsState, 'base64')
      note.editorFormatVersion = 2
      note.content = content
    } else if (migrateEditor === true) {
      return response.status(400).json({ success: false, message: 'A supported editor format version is required' })
    } else if (title !== undefined) {
      note.title = title.trim()
    }

    if (migrateEditor !== true && yjsState !== undefined) {
      if (!isValidYjsState(yjsState)) {
        return response.status(400).json({ success: false, message: 'A valid collaborative document state is required' })
      }
      const merged = mergeDocumentState(note.yjsState, yjsState, note.content || '')
      note.content = note.editorFormatVersion >= 2 && typeof content === 'string'
        ? content
        : merged.content
      note.yjsState = merged.state
    } else if (migrateEditor !== true && content !== undefined) {
      note.content = content
      note.yjsState = null
    }
    note.lastModifiedBy = userId
    await note.save()

    response.status(200).json({ success: true, data: serializeNote(note) })
  } catch (error) {
    console.error('Update note error:', error)
    response.status(500).json({ success: false, message: 'Failed to update note' })
  }
}

export const updateNote = (request, response) =>
  withDocumentLock(`note:${request.params.noteId}`, () =>
    updateNoteOperation(request, response)
  )

export const createNoteVersion = async (request, response) => {
  try {
    const { noteId } = request.params
    const { summary } = request.body
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return
    const userName = await resolveUserName(userId, request.user?.name)

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })
    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to create note versions' })
    }
    if (!checkNotePermission(note, userId, 'edit')) {
      return response.status(403).json({ success: false, message: 'You only have view access for this note' })
    }

    const versionStr = `v1.${note.versions.length}`
    note.versions.unshift({
      version: versionStr,
      title: note.title,
      content: note.content,
      yjsState: note.yjsState,
      editorFormatVersion: note.editorFormatVersion,
      summary: summary || `Snapshot by ${userName}`,
      modifiedBy: userId,
      modifiedByName: userName,
    })
    await note.save()

    response.status(201).json({ success: true, data: note.versions[0] })
  } catch (error) {
    console.error('Create version error:', error)
    response.status(500).json({ success: false, message: 'Failed to create note version' })
  }
}

const rollbackNoteVersionOperation = async (request, response) => {
  try {
    const { noteId } = request.params
    const { versionId } = request.body
    const userId = request.user?.userId

    if (!versionId) {
      return response.status(400).json({ success: false, message: 'versionId is required for rollback' })
    }
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })
    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to rollback this note' })
    }

    if (!checkNotePermission(note, userId, 'edit')) {
      return response.status(403).json({ success: false, message: 'You do not have permission to rollback this note' })
    }

    const targetVersion = note.versions.id(versionId) || note.versions.find((v) => v.version === versionId)
    if (!targetVersion) {
      return response.status(404).json({ success: false, message: 'Target version not found' })
    }

    note.title = targetVersion.title
    note.content = targetVersion.content
    note.yjsState = targetVersion.yjsState ||
      mergeDocumentState(null, null, targetVersion.content).state
    note.editorFormatVersion = targetVersion.editorFormatVersion || 1
    note.lastModifiedBy = userId
    await note.save()

    response.status(200).json({
      success: true,
      message: `Restored to ${targetVersion.version}`,
      data: serializeNote(note),
    })
  } catch (error) {
    console.error('Rollback error:', error)
    response.status(500).json({ success: false, message: 'Failed to rollback note' })
  }
}

export const rollbackNoteVersion = (request, response) =>
  withDocumentLock(`note:${request.params.noteId}`, () =>
    rollbackNoteVersionOperation(request, response)
  )

export const addNoteComment = async (request, response) => {
  try {
    const { noteId } = request.params
    const { content, section, mentions = [] } = request.body
    const userId = request.user?.userId

    if (!content || !content.trim()) {
      return response.status(400).json({ success: false, message: 'Comment content is required' })
    }
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return
    const userName = await resolveUserName(userId, request.user?.name)

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })
    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to comment on this note' })
    }

    const newComment = {
      author: userId,
      authorName: userName,
      content: content.trim(),
      section: section || '',
      replies: [],
    }
    note.comments.push(newComment)
    await note.save()

    const createdComment = note.comments[note.comments.length - 1]

    for (const recipientId of mentions) {
      createNotification({
        recipient: recipientId,
        sender: userId,
        groupId: note.groupId,
        type: 'note',
        title: 'Note Discussion Mention',
        message: `${userName} mentioned you on "${note.title}": "${content.slice(0, 50)}"`,
      })
    }

    response.status(201).json({ success: true, data: createdComment })
  } catch (error) {
    console.error('Add comment error:', error)
    response.status(500).json({ success: false, message: 'Failed to add comment' })
  }
}

export const replyNoteComment = async (request, response) => {
  try {
    const { noteId, commentId } = request.params
    const { content } = request.body
    const userId = request.user?.userId

    if (!content || !content.trim()) {
      return response.status(400).json({ success: false, message: 'Reply content is required' })
    }
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return
    const userName = await resolveUserName(userId, request.user?.name)

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })
    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to reply to this note' })
    }

    const comment = note.comments.id(commentId)
    if (!comment) return response.status(404).json({ success: false, message: 'Comment not found' })

    const replyObj = {
      author: userId,
      authorName: userName,
      content: content.trim(),
    }
    comment.replies.push(replyObj)
    await note.save()

    const createdReply = comment.replies[comment.replies.length - 1]
    response.status(201).json({ success: true, data: createdReply, comment })
  } catch (error) {
    console.error('Reply comment error:', error)
    response.status(500).json({ success: false, message: 'Failed to reply to comment' })
  }
}

export const resolveNoteComment = async (request, response) => {
  try {
    const { noteId, commentId } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })
    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to update comments' })
    }

    const comment = note.comments.id(commentId)
    if (!comment) return response.status(404).json({ success: false, message: 'Comment not found' })

    comment.resolved = !comment.resolved
    await note.save()

    response.status(200).json({ success: true, data: comment })
  } catch (error) {
    console.error('Resolve comment error:', error)
    response.status(500).json({ success: false, message: 'Failed to resolve comment' })
  }
}

export const updateNotePermissions = async (request, response) => {
  try {
    const { noteId } = request.params
    const { defaultAccess, editors, viewers } = request.body
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(noteId)) {
      return response.status(400).json({ success: false, message: 'Invalid note ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const note = await Note.findById(noteId)
    if (!note) return response.status(404).json({ success: false, message: 'Note not found' })
    if (!await isActiveGroupMember(note.groupId, userId)) {
      return response.status(403).json({ success: false, message: 'You must be an active group member to manage note permissions' })
    }

    if (!checkNotePermission(note, userId, 'permission')) {
      return response.status(403).json({ success: false, message: 'Only the note owner can update permissions' })
    }

    if (defaultAccess) note.permissions.defaultAccess = defaultAccess
    if (editors) note.permissions.editors = editors
    if (viewers) note.permissions.viewers = viewers
    await note.save()

    response.status(200).json({ success: true, data: note.permissions })
  } catch (error) {
    console.error('Permissions update error:', error)
    response.status(500).json({ success: false, message: 'Failed to update note permissions' })
  }
}
