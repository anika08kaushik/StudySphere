import mongoose from 'mongoose'
import Notification from '../models/Notification.js'

let globalIo = null

export const setNotificationIo = (io) => {
  globalIo = io
}

export const createNotification = async ({
  recipient,
  sender = null,
  groupId = null,
  type = 'general',
  title = '',
  message,
  metadata = {},
  io = globalIo,
}) => {
  try {
    if (!recipient || !message) {
      throw new Error('Recipient and message are required for notification')
    }

    if (!mongoose.isValidObjectId(recipient)) {
      throw new Error('A valid notification recipient is required')
    }
    if (mongoose.connection.readyState !== 1) {
      throw new Error('Database connection unavailable')
    }

    const notificationObj = await Notification.create({
      recipient,
      sender: mongoose.isValidObjectId(sender) ? sender : null,
      groupId: mongoose.isValidObjectId(groupId) ? groupId : null,
      type,
      title,
      message,
      metadata,
    })

    // Real-time delivery
    const socketServer = io || globalIo
    if (socketServer) {
      const payload = notificationObj?.toObject ? notificationObj.toObject() : notificationObj
      // Notifications are private to each recipient.
      socketServer.to(`user:${recipient}`).emit('notification:new', payload)
    }

    return notificationObj
  } catch (error) {
    console.error('Failed to create notification:', error.message)
    return null
  }
}

export default {
  createNotification,
  setNotificationIo,
}
