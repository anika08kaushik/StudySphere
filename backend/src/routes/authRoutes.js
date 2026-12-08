import express from 'express'
import {
  registerUser,
  loginUser,
  verifyLoginOTP,
} from '../controllers/authController.js'

const router = express.Router()

router.post('/register', registerUser)
router.post('/login', loginUser)
router.post('/verify-otp', verifyLoginOTP)

export default router
