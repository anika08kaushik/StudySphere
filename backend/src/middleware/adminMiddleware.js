import mongoose from 'mongoose'
import User from '../models/User.js'

const requireAdmin = async (request, response, next) => {
  try {
    const userId = request.user?.userId

    if (!userId || !mongoose.isValidObjectId(userId)) {
      return response.status(401).json({
        success: false,
        message: 'Authentication required',
      })
    }

    const user = await User.findById(userId)
      .select('_id role')
      .lean()

    if (!user) {
      return response.status(401).json({
        success: false,
        message: 'User account not found',
      })
    }

    if (user.role !== 'admin') {
      return response.status(403).json({
        success: false,
        message: 'Admin access required',
      })
    }

    request.admin = user
    next()
  } catch (error) {
    console.error('Admin authorization error:', error)

    return response.status(500).json({
      success: false,
      message: 'Unable to verify admin permissions',
    })
  }
}

export default requireAdmin
