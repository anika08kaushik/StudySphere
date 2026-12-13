import express from 'express'
import {
  registerUser,
  loginUser,
  verifyLoginOTP,
} from '../controllers/authController.js'
import { authRateLimiter } from '../middleware/rateLimitMiddleware.js'

const router = express.Router()

router.post('/register', authRateLimiter, registerUser)
router.post('/login', authRateLimiter, loginUser)
router.post('/verify-otp', authRateLimiter, verifyLoginOTP)

export default router
