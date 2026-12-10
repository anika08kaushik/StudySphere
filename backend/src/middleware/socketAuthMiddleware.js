import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import User from '../models/User.js'

const socketAuthMiddleware = async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token
    if (!token) {
      return next(new Error('Authentication required'))
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    if (!mongoose.isValidObjectId(decoded.userId)) {
      return next(new Error('Invalid or expired token'))
    }

    let dbUser = null
    if (mongoose.connection.readyState === 1) {
      dbUser = await User.findById(decoded.userId).select('name profilePhoto').lean()
      if (!dbUser) {
        return next(new Error('Invalid or expired token'))
      }
    }

    socket.user = {
      userId: String(dbUser?._id || decoded.userId),
      name: dbUser?.name || decoded.name || 'Student',
      profilePhoto: dbUser?.profilePhoto || null,
    }
    return next()
  } catch (error) {
    next(new Error('Invalid or expired token'))
  }
}

export default socketAuthMiddleware
