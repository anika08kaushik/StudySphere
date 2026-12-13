import User from '../models/User.js'

const profileFields = 'name email role department semester skills bio profilePhoto messageBubbleColor'
const MESSAGE_BUBBLE_COLORS = new Set(['#EDE5FA', '#E5F2E8', '#E5EFF9', '#F9E7EF', '#FBF0D9'])

export const getProfile = async (request, response) => {
  try {
    const user = await User.findById(request.user.userId).select(profileFields).lean()

    if (!user) {
      return response.status(404).json({
        success: false,
        message: 'User not found',
      })
    }

    return response.status(200).json({
      success: true,
      data: {
        ...user,
        role: user.role || 'student',
      },
    })
  } catch (error) {
    console.error('Get profile error:', error)

    return response.status(500).json({
      success: false,
      message: 'Unable to get profile',
    })
  }
}

export const updateProfile = async (request, response) => {
  try {
    const {
      name,
      department,
      semester,
      skills,
      bio,
      profilePhoto,
      messageBubbleColor,
    } = request.body

    const updates = {}
    if (department !== undefined) updates.department = department
    if (semester !== undefined) updates.semester = semester
    if (skills !== undefined) updates.skills = skills
    if (bio !== undefined) updates.bio = bio
    if (profilePhoto !== undefined) updates.profilePhoto = profilePhoto
    if (messageBubbleColor !== undefined) {
      if (!MESSAGE_BUBBLE_COLORS.has(messageBubbleColor)) {
        return response.status(400).json({
          success: false,
          message: 'Invalid message bubble color',
        })
      }
      updates.messageBubbleColor = messageBubbleColor
    }

    if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
      return response.status(400).json({
        success: false,
        message: 'Name cannot be empty',
      })
    }
    if (name !== undefined) updates.name = name.trim()

    const user = await User.findByIdAndUpdate(
      request.user.userId,
      { $set: updates },
      { new: true, runValidators: true, select: profileFields },
    ).lean()

    if (!user) {
      return response.status(404).json({
        success: false,
        message: 'User not found',
      })
    }

    return response.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        ...user,
        role: user.role || 'student',
      },
    })
  } catch (error) {
    console.error('Update profile error:', error)

    return response.status(500).json({
      success: false,
      message: 'Unable to update profile',
    })
  }
}
