import express from 'express'
import authenticate from '../middleware/authMiddleware.js'
import {
  getMessages,
  createMessage,
  editMessage,
  deleteMessage,
  togglePinMessage,
  toggleReaction,
} from '../controllers/messageController.js'

const router = express.Router()

// Group Messages CRUD
router.get('/groups/:groupId/messages', authenticate, getMessages)
router.post('/groups/:groupId/messages', authenticate, createMessage)

// Message Direct Operations
router.put('/messages/:messageId', authenticate, editMessage)
router.delete('/messages/:messageId', authenticate, deleteMessage)
router.patch('/messages/:messageId/pin', authenticate, togglePinMessage)
router.post('/messages/:messageId/reactions', authenticate, toggleReaction)

export default router