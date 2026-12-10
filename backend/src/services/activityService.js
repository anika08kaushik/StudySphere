import mongoose from 'mongoose'
import Activity from '../models/Activity.js'

let globalIo = null

export const setActivityIo = (io) => {
  globalIo = io
}

export const createActivity = async ({
  userId = null,
  user = null,
  userName = 'Student',
  groupId = null,
  type = 'task',
  action,
  target = '',
  targetId = null,
  io = globalIo,
}) => {
  try {
    if (!action) {
      throw new Error('Action is required for activity log')
    }

    const effectiveUser = userId || user || null
    if (mongoose.connection.readyState !== 1) {
      throw new Error('Database connection unavailable')
    }

    const activityObj = await Activity.create({
      user: effectiveUser,
      userName,
      groupId: groupId || null,
      type,
      action,
      target: target || (targetId ? String(targetId) : ''),
    })

    // Real-time broadcast
    const socketServer = io || globalIo
    if (socketServer) {
      if (groupId) {
        socketServer.to(String(groupId)).emit('activity:new', activityObj)
      }
    }

    return activityObj
  } catch (error) {
    console.error('Failed to create activity:', error.message)
    return null
  }
}

export default {
  createActivity,
  setActivityIo,
}
