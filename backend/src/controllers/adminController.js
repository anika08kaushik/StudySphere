import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import User from '../models/User.js'

const publicUserFields =
  'name email role department semester skills bio profilePhoto createdAt updatedAt'

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const isValidEmail = (email) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

// Basic non-atomic guard; concurrent admin updates require a DB transaction.
const isLastAdmin = async () => {
  const adminCount = await User.countDocuments({ role: 'admin' })
  return adminCount <= 1
}

export const getAllUsers = async (request, response) => {
  try {
    const page = Math.max(1, Number(request.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 20))
    const search = String(request.query.search || '').trim()

    const filter = search
      ? {
          $or: [
            { name: { $regex: escapeRegex(search), $options: 'i' } },
            { email: { $regex: escapeRegex(search), $options: 'i' } },
          ],
        }
      : {}

    const [users, total] = await Promise.all([
      User.find(filter)
        .select(publicUserFields)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      User.countDocuments(filter),
    ])

    return response.status(200).json({
      success: true,
      data: {
        users,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
    })
  } catch (error) {
    console.error('Get users error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to retrieve users',
    })
  }
}

export const getUserById = async (request, response) => {
  try {
    if (!mongoose.isValidObjectId(request.params.id)) {
      return response.status(400).json({
        success: false,
        message: 'Invalid user ID',
      })
    }

    const user = await User.findById(request.params.id)
      .select(publicUserFields)
      .lean()

    if (!user) {
      return response.status(404).json({
        success: false,
        message: 'User not found',
      })
    }

    return response.status(200).json({
      success: true,
      data: { user },
    })
  } catch (error) {
    console.error('Get user error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to retrieve user',
    })
  }
}

export const createUser = async (request, response) => {
  try {
    const {
      name,
      email,
      password,
      department,
      semester,
      skills,
      bio,
      role,
    } = request.body || {}

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      return response.status(400).json({
        success: false,
        message: 'Name, valid email, and password of at least 6 characters are required',
      })
    }

    if (role !== undefined && !['student', 'admin'].includes(role)) {
      return response.status(400).json({
        success: false,
        message: 'Invalid role',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()

    if (!isValidEmail(normalizedEmail)) {
      return response.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      })
    }

    const existing = await User.findOne({ email: normalizedEmail })

    if (existing) {
      return response.status(409).json({
        success: false,
        message: 'Email is already registered',
      })
    }

    const hashedPassword = await bcrypt.hash(password, 10)

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      department,
      semester,
      skills,
      bio,
      role: role || 'student',
    })

    return response.status(201).json({
      success: true,
      message: 'User created successfully',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          department: user.department,
          semester: user.semester,
        },
      },
    })
  } catch (error) {
    if (error?.code === 11000) {
      return response.status(409).json({
        success: false,
        message: 'Email is already registered',
      })
    }

    console.error('Create user error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to create user',
    })
  }
}

export const updateUser = async (request, response) => {
  try {
    const { id } = request.params

    if (!mongoose.isValidObjectId(id)) {
      return response.status(400).json({
        success: false,
        message: 'Invalid user ID',
      })
    }

    const allowedFields = [
      'name',
      'email',
      'department',
      'semester',
      'skills',
      'bio',
      'profilePhoto',
      'role',
    ]

    const updates = {}

    for (const field of allowedFields) {
      if (request.body?.[field] !== undefined) {
        updates[field] = request.body[field]
      }
    }

    if (
      updates.role !== undefined &&
      !['student', 'admin'].includes(updates.role)
    ) {
      return response.status(400).json({
        success: false,
        message: 'Invalid role',
      })
    }

    if (updates.name !== undefined) {
      if (typeof updates.name !== 'string' || !updates.name.trim()) {
        return response.status(400).json({
          success: false,
          message: 'Name cannot be empty',
        })
      }

      updates.name = updates.name.trim()
    }

    if (updates.email !== undefined) {
      if (
        typeof updates.email !== 'string' ||
        !isValidEmail(updates.email.trim())
      ) {
        return response.status(400).json({
          success: false,
          message: 'Please provide a valid email address',
        })
      }

      updates.email = updates.email.trim().toLowerCase()
    }

    if (id === String(request.admin._id) && updates.role === 'student') {
      return response.status(400).json({
        success: false,
        message: 'You cannot remove your own admin role',
      })
    }

    if (updates.role === 'student') {
      const existingUser = await User.findById(id).select('role').lean()
      if (existingUser?.role === 'admin' && await isLastAdmin()) {
        return response.status(400).json({
          success: false,
          message: 'You cannot demote the last administrator',
        })
      }
    }

    const user = await User.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true },
    ).select(publicUserFields)

    if (!user) {
      return response.status(404).json({
        success: false,
        message: 'User not found',
      })
    }

    return response.status(200).json({
      success: true,
      message: 'User updated successfully',
      data: { user },
    })
  } catch (error) {
    if (error?.code === 11000) {
      return response.status(409).json({
        success: false,
        message: 'Email is already registered',
      })
    }

    console.error('Update user error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to update user',
    })
  }
}

export const deleteUser = async (request, response) => {
  try {
    const { id } = request.params

    if (!mongoose.isValidObjectId(id)) {
      return response.status(400).json({
        success: false,
        message: 'Invalid user ID',
      })
    }

    if (id === String(request.admin._id)) {
      return response.status(400).json({
        success: false,
        message: 'You cannot delete your own admin account',
      })
    }

    const existingUser = await User.findById(id).select('role').lean()

    if (existingUser?.role === 'admin' && await isLastAdmin()) {
      return response.status(400).json({
        success: false,
        message: 'You cannot delete the last administrator',
      })
    }

    const user = await User.findByIdAndDelete(id)

    if (!user) {
      return response.status(404).json({
        success: false,
        message: 'User not found',
      })
    }

    return response.status(200).json({
      success: true,
      message: 'User deleted successfully',
    })
  } catch (error) {
    console.error('Delete user error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to delete user',
    })
  }
}
