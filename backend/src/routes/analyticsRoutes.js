import express from 'express'
import authenticate from '../middleware/authMiddleware.js'
import {
  getGroupAnalytics,
  getPersonalAnalytics,
  getSubjectAnalytics,
  getWeeklyAnalytics,
} from '../controllers/analyticsController.js'

const router = express.Router()

router.use(authenticate)

router.get('/personal', getPersonalAnalytics)
router.get('/group/:groupId', getGroupAnalytics)
router.get('/subjects', getSubjectAnalytics)
router.get('/weekly', getWeeklyAnalytics)

export default router
