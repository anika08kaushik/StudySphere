import mongoose from 'mongoose'
import Activity from '../models/Activity.js'
import User from '../models/User.js'
import Membership from '../models/Membership.js'

export const getActivities = async (request, response) => {
  try {
    const { groupId } = request.query
    const userId = request.user?.userId

    if (!groupId || !mongoose.isValidObjectId(groupId)) {
      return response.status(400).json({ success: false, message: 'A valid groupId is required' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (mongoose.connection.readyState !== 1) {
      return response.status(503).json({ success: false, message: 'Activity data is temporarily unavailable' })
    }

    const membership = await Membership.findOne({ userId, groupId, status: 'active' })
    if (!membership) {
      return response.status(403).json({ success: false, message: 'You are not an active member of this study group' })
    }

    const activities = await Activity.find({ groupId })
      .sort({ createdAt: -1 })
      .limit(50)

    response.status(200).json({
      success: true,
      data: activities,
    })
  } catch (error) {
    console.error('Get activities error:', error)
    response.status(500).json({ success: false, message: 'Failed to fetch activities' })
  }
}

export const createActivity = async (request, response) => {
  try {
    const { type, action, target, groupId } = request.body
    const userId = request.user?.userId
    let userName = request.user?.name

    if (typeof action !== 'string' || !action.trim()) {
      return response.status(400).json({ success: false, message: 'Action is required' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (groupId && !mongoose.isValidObjectId(groupId)) {
      return response.status(400).json({ success: false, message: 'Invalid groupId format' })
    }
    if (mongoose.connection.readyState !== 1) {
      return response.status(503).json({ success: false, message: 'Activity data is temporarily unavailable' })
    }
    if (groupId) {
      const membership = await Membership.findOne({ userId, groupId, status: 'active' })
      if (!membership) {
        return response.status(403).json({ success: false, message: 'You are not an active member of this study group' })
      }
    }

    if (!userName) {
      const userDoc = await User.findById(userId).select('name').lean()
      userName = userDoc?.name || 'Student'
    }
    const activity = await Activity.create({
      user: userId,
      userName,
      groupId: groupId || null,
      type: type || 'task',
      action: action.trim(),
      target: target || '',
    })

    response.status(201).json({ success: true, data: activity })
  } catch (error) {
    console.error('Create activity error:', error)
    response.status(500).json({ success: false, message: 'Failed to create activity' })
  }
}
