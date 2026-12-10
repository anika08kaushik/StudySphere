import express from 'express'
import authMiddleware from '../middleware/authMiddleware.js'
import authorizeGroup from '../middleware/authzMiddleware.js'
import { getActivities, createActivity } from '../controllers/activityController.js'

const router = express.Router()

router.get('/', authMiddleware, authorizeGroup, getActivities)
router.post('/', authMiddleware, createActivity)

export default router
