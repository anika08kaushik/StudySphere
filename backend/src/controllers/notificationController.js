import mongoose from 'mongoose'
import Notification from '../models/Notification.js'

export const getNotifications = async (request, response) => {
  try {
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (mongoose.connection.readyState !== 1) {
      return response.status(503).json({ success: false, message: 'Notification data is temporarily unavailable' })
    }

    const notifications = await Notification.find({ recipient: userId })
      .populate('sender', 'name profilePhoto email')
      .sort({ createdAt: -1 })
      .limit(50)

    response.status(200).json({
      success: true,
      data: notifications,
    })
  } catch (error) {
    console.error('Get notifications error:', error)
    response.status(500).json({ success: false, message: 'Failed to fetch notifications' })
  }
}

export const markNotificationRead = async (request, response) => {
  try {
    const { id } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(id)) {
      return response.status(400).json({ success: false, message: 'Invalid notification ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (mongoose.connection.readyState !== 1) {
      return response.status(503).json({ success: false, message: 'Notification data is temporarily unavailable' })
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: id, recipient: userId },
      { read: true },
      { new: true },
    )
    if (!notification) {
      return response.status(404).json({ success: false, message: 'Notification not found' })
    }
    response.status(200).json({ success: true, message: 'Notification marked as read' })
  } catch (error) {
    console.error('Mark read error:', error)
    response.status(500).json({ success: false, message: 'Failed to update notification' })
  }
}

export const markNotificationUnread = async (request, response) => {
  try {
    const { id } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(id)) {
      return response.status(400).json({ success: false, message: 'Invalid notification ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (mongoose.connection.readyState !== 1) {
      return response.status(503).json({ success: false, message: 'Notification data is temporarily unavailable' })
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: id, recipient: userId },
      { read: false },
      { new: true },
    )
    if (!notification) {
      return response.status(404).json({ success: false, message: 'Notification not found' })
    }
    response.status(200).json({ success: true, message: 'Notification marked as unread' })
  } catch (error) {
    console.error('Mark unread error:', error)
    response.status(500).json({ success: false, message: 'Failed to update notification' })
  }
}

export const markAllNotificationsRead = async (request, response) => {
  try {
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (mongoose.connection.readyState !== 1) {
      return response.status(503).json({ success: false, message: 'Notification data is temporarily unavailable' })
    }

    await Notification.updateMany({ recipient: userId, read: false }, { read: true })
    response.status(200).json({ success: true, message: 'All notifications marked as read' })
  } catch (error) {
    console.error('Mark all read error:', error)
    response.status(500).json({ success: false, message: 'Failed to mark all as read' })
  }
}
