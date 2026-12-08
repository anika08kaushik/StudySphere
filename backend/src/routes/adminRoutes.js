import express from 'express'
import authenticate from '../middleware/authMiddleware.js'
import requireAdmin from '../middleware/adminMiddleware.js'

import {
  getAllUsers,
  getUserById,
  createUser,
  updateUser,
  deleteUser,
} from '../controllers/adminController.js'

const router = express.Router()

router.use(authenticate, requireAdmin)

router.get('/users', getAllUsers)
router.get('/users/:id', getUserById)
router.post('/users', createUser)
router.put('/users/:id', updateUser)
router.delete('/users/:id', deleteUser)

export default router
