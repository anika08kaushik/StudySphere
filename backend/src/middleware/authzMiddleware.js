import Membership from '../models/Membership.js'

const authorizeGroup = async (request, response, next) => {
  try {
    const { groupId } = request.params || request.body || {}

    if (!groupId) {
      return response.status(400).json({
        success: false,
        message: 'Group ID is required',
      })
    }

    // Check if user is a member of the group
    const isMember = await Membership.findOne({
      userId: request.user.userId,
      groupId,
      status: 'active',
    })

    if (!isMember) {
      return response.status(403).json({
        success: false,
        message: 'Access denied: You are not a member of this study group',
      })
    }

    next()
  } catch (error) {
    console.error('Authorization error:', error)
    return response.status(500).json({
      success: false,
      message: 'Authorization error',
    })
  }
}

export default authorizeGroup