import express from 'express'
import authMiddleware from '../middleware/authMiddleware.js'
import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from '../controllers/notificationController.js'

const router = express.Router()

router.use(authMiddleware)

router.get('/', getNotifications)
router.patch('/:id/read', markNotificationRead)
router.patch('/read-all', markAllNotificationsRead)

export default router
