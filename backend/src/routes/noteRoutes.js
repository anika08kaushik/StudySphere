import express from 'express'
import authenticate from '../middleware/authMiddleware.js'
import {
  getNotes,
  getNoteById,
  createNote,
  updateNote,
  createNoteVersion,
  rollbackNoteVersion,
  addNoteComment,
  replyNoteComment,
  resolveNoteComment,
  updateNotePermissions,
} from '../controllers/noteController.js'

const router = express.Router()

// Group notes collection
router.get('/groups/:groupId/notes', authenticate, getNotes)
router.post('/groups/:groupId/notes', authenticate, createNote)

// Individual note operations
router.get('/notes/:noteId', authenticate, getNoteById)
router.put('/notes/:noteId', authenticate, updateNote)

// Versions & Rollback
router.post('/notes/:noteId/versions', authenticate, createNoteVersion)
router.post('/notes/:noteId/rollback', authenticate, rollbackNoteVersion)

// Discussions & Comments
router.post('/notes/:noteId/comments', authenticate, addNoteComment)
router.post('/notes/:noteId/comments/:commentId/reply', authenticate, replyNoteComment)
router.patch('/notes/:noteId/comments/:commentId/resolve', authenticate, resolveNoteComment)

// Permissions Management
router.patch('/notes/:noteId/permissions', authenticate, updateNotePermissions)

export default router
