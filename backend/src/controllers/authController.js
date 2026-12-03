import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import User from '../models/User.js'
import LoginOTP from '../models/LoginOTP.js'
import { sendWelcomeEmail, sendLoginOTPEmail } from '../services/emailService.js'

const OTP_EXPIRY_MS = 5 * 60 * 1000
const OTP_RESEND_COOLDOWN_MS = 60 * 1000
const MAX_OTP_ATTEMPTS = 5

const generateToken = (userId) => {
  return jwt.sign(
    { userId: String(userId) },
    process.env.JWT_SECRET,
    { expiresIn: '30d' },
  )
}

export const generateOTP = () =>
  crypto.randomInt(100000, 1000000).toString()

export const hashOTP = (otp) => {
  const secret = process.env.OTP_SECRET?.trim()

  if (!secret) {
    throw new Error('OTP_SECRET is not configured')
  }

  return crypto
    .createHmac('sha256', secret)
    .update(String(otp))
    .digest('hex')
}

export const safeCompareHashes = (first, second) => {
  if (typeof first !== 'string' || typeof second !== 'string' || !first || !second) {
    return false
  }

  const firstBuffer = Buffer.from(first, 'hex')
  const secondBuffer = Buffer.from(second, 'hex')

  return (
    firstBuffer.length > 0 &&
    firstBuffer.length === secondBuffer.length &&
    crypto.timingSafeEqual(firstBuffer, secondBuffer)
  )
}

const createAndSendOTP = async (user) => {
  const existingOTP = await LoginOTP.findOne({
    user: user._id,
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: -1 })

  if (
    existingOTP &&
    Date.now() - existingOTP.createdAt.getTime() < OTP_RESEND_COOLDOWN_MS
  ) {
    return { cooldown: true }
  }

  await LoginOTP.deleteMany({ user: user._id })

  const otp = generateOTP()
  const otpHash = hashOTP(otp)

  const otpRecord = await LoginOTP.create({
    user: user._id,
    otpHash,
    expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
    attempts: 0,
    maxAttempts: MAX_OTP_ATTEMPTS,
  })

  try {
    await sendLoginOTPEmail({
      to: user.email,
      name: user.name,
      otp,
    })
  } catch (error) {
    await LoginOTP.deleteOne({ _id: otpRecord._id })
    throw error
  }

  return { sent: true }
}

export const registerUser = async (request, response) => {
  try {
    const {
      name,
      email,
      password,
      department,
      semester,
      skills,
      bio,
    } = request.body || {}

    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return response.status(400).json({
        success: false,
        message: 'Name, email and password are required',
      })
    }

    if (password.length < 6) {
      return response.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()

    const existingUser = await User.findOne({
      email: normalizedEmail,
    })

    if (existingUser) {
      return response.status(409).json({
        success: false,
        message: 'User already exists',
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
    })

    const emailResult = await sendWelcomeEmail({
      to: user.email,
      name: user.name,
    })

    const token = generateToken(user._id)

    return response.status(201).json({
      success: true,
      message: 'Registration successful',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role || 'student',
          department: user.department,
          semester: user.semester,
          skills: user.skills,
          bio: user.bio,
          profilePhoto: user.profilePhoto,
        },
        token,
        welcomeEmailSent: emailResult.sent,
      },
    })
  } catch (error) {
    if (error?.code === 11000) {
      return response.status(409).json({
        success: false,
        message: 'User already exists',
      })
    }

    console.error('Registration error:', error)

    return response.status(500).json({
      success: false,
      message: 'Unable to register user',
    })
  }
}

export const loginUser = async (request, response) => {
  try {
    const { email, password } = request.body || {}

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return response.status(400).json({
        success: false,
        message: 'Email and password are required',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()

    const user = await User.findOne({
      email: normalizedEmail,
    }).select('+password')

    if (!user) {
      return response.status(401).json({
        success: false,
        message: 'Invalid email or password',
      })
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.password,
    )

    if (!passwordMatches) {
      return response.status(401).json({
        success: false,
        message: 'Invalid email or password',
      })
    }

    const result = await createAndSendOTP(user)

    if (result.cooldown) {
      return response.status(429).json({
        success: false,
        message: 'Please wait before requesting another OTP',
      })
    }

    return response.status(200).json({
      success: true,
      requiresOTP: true,
      message: 'Verification code sent to your registered email',
      data: {
        email: user.email,
      },
    })
  } catch (error) {
    console.error('Login OTP error:', error)

    return response.status(503).json({
      success: false,
      message: 'Unable to send verification code. Please try again.',
    })
  }
}

export const verifyLoginOTP = async (request, response) => {
  try {
    const { email, otp } = request.body || {}

    if (
      typeof email !== 'string' ||
      !email.trim() ||
      typeof otp !== 'string' ||
      !/^\d{6}$/.test(otp)
    ) {
      return response.status(400).json({
        success: false,
        message: 'A valid six-digit OTP is required',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()

    const user = await User.findOne({
      email: normalizedEmail,
    })

    if (!user) {
      return response.status(401).json({
        success: false,
        message: 'Invalid or expired verification code',
      })
    }

    const now = new Date()

    const otpRecord = await LoginOTP.findOne({
      user: user._id,
      consumedAt: null,
      expiresAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .select('+otpHash')

    if (!otpRecord || otpRecord.attempts >= otpRecord.maxAttempts) {
      return response.status(401).json({
        success: false,
        message: 'Invalid or expired verification code',
      })
    }

    const submittedHash = hashOTP(otp)

    if (!safeCompareHashes(otpRecord.otpHash, submittedHash)) {
      const updated = await LoginOTP.updateOne(
        {
          _id: otpRecord._id,
          consumedAt: null,
          attempts: { $lt: otpRecord.maxAttempts },
          expiresAt: { $gt: now },
        },
        { $inc: { attempts: 1 } },
      )

      return response.status(401).json({
        success: false,
        message: updated.modifiedCount
          ? 'Incorrect verification code'
          : 'Invalid or expired verification code',
      })
    }

    // Atomically consume the OTP to prevent simultaneous reuse.
    const consumed = await LoginOTP.findOneAndUpdate(
      {
        _id: otpRecord._id,
        consumedAt: null,
        attempts: { $lt: otpRecord.maxAttempts },
        expiresAt: { $gt: now },
      },
      { $set: { consumedAt: now } },
      { new: true },
    )

    if (!consumed) {
      return response.status(401).json({
        success: false,
        message: 'Invalid or expired verification code',
      })
    }

    const token = generateToken(user._id)

    return response.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role || 'student',
          department: user.department,
          semester: user.semester,
          skills: user.skills,
          bio: user.bio,
          profilePhoto: user.profilePhoto,
        },
        token,
      },
    })
  } catch (error) {
    console.error('OTP verification error:', error)

    return response.status(500).json({
      success: false,
      message: 'Unable to verify OTP',
    })
  }
}