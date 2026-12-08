import mongoose from 'mongoose'
import {
  AnalyticsInputError,
  getGroupAnalytics as buildGroupAnalytics,
  getPersonalAnalytics as buildPersonalAnalytics,
  getSubjectAnalytics as buildSubjectAnalytics,
  getWeeklyAnalytics as buildWeeklyAnalytics,
} from '../services/analyticsService.js'

const getAuthenticatedUserId = (request, response) => {
  const userId = request.user?.userId
  if (!mongoose.isValidObjectId(userId)) {
    response.status(401).json({ success: false, message: 'Authentication required' })
    return null
  }
  return new mongoose.Types.ObjectId(userId)
}

const sendAnalytics = async (response, operation, label) => {
  try {
    const data = await operation()
    return response.status(200).json({ success: true, data })
  } catch (error) {
    if (error instanceof AnalyticsInputError || [403, 404].includes(error.statusCode)) {
      return response.status(error.statusCode).json({
        success: false,
        message: error.message,
      })
    }

    console.error(`${label} error:`, error)
    return response.status(500).json({
      success: false,
      message: `Unable to calculate ${label.toLowerCase()}`,
    })
  }
}

export const getPersonalAnalytics = async (request, response) => {
  const userId = getAuthenticatedUserId(request, response)
  if (!userId) return

  return sendAnalytics(
    response,
    () => buildPersonalAnalytics(userId, request.query.range),
    'Personal analytics',
  )
}

export const getGroupAnalytics = async (request, response) => {
  const userId = getAuthenticatedUserId(request, response)
  if (!userId) return

  return sendAnalytics(
    response,
    () => buildGroupAnalytics(userId, request.params.groupId, request.query.range),
    'Group analytics',
  )
}

export const getSubjectAnalytics = async (request, response) => {
  const userId = getAuthenticatedUserId(request, response)
  if (!userId) return

  return sendAnalytics(
    response,
    () =>
      buildSubjectAnalytics(
        userId,
        request.query.range,
        request.query.groupId || null,
      ),
    'Subject analytics',
  )
}

export const getWeeklyAnalytics = async (request, response) => {
  const userId = getAuthenticatedUserId(request, response)
  if (!userId) return

  return sendAnalytics(
    response,
    () =>
      buildWeeklyAnalytics(
        userId,
        request.query.weekStart,
        request.query.groupId || null,
      ),
    'Weekly analytics',
  )
}

export default {
  getPersonalAnalytics,
  getGroupAnalytics,
  getSubjectAnalytics,
  getWeeklyAnalytics,
}
