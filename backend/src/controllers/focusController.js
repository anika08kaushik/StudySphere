import mongoose from 'mongoose'
import FocusSession from '../models/FocusSession.js'
import FocusTimerState from '../models/FocusTimerState.js'
import StudyGroup from '../models/StudyGroup.js'
import Membership from '../models/Membership.js'
import { createActivity } from '../services/activityService.js'

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id)

const getStartOfDay = (date = new Date()) => {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

// Date key in the user's local timezone (not UTC) so day boundaries, daily
// breakdown and streaks stay on the calendar day the session actually
// happened in for the user.
const localDateKey = (date = new Date()) => {
  const d = new Date(date)
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${month}-${day}`
}

// POST /api/focus/sessions
export const recordSession = async (request, response) => {
  try {
    const userId = request.user?.userId
    const {
      groupId,
      subject,
      startTime,
      endTime,
      duration,
      status = 'COMPLETED',
      sessionType = 'FOCUS',
      targetMinutes = 25,
      notes = '',
    } = request.body

    // Client-side idempotency id: retries (StrictMode re-runs, flaky network,
    // double timer completion) must never create a second copy of a session.
    const eventId =
      typeof request.body?.eventId === 'string' && request.body.eventId.trim()
        ? request.body.eventId.trim()
        : null

    if (duration === undefined || typeof duration !== 'number' || duration < 0) {
      return response.status(400).json({
        success: false,
        message: 'Valid duration in seconds is required',
      })
    }

    const validStatuses = ['COMPLETED', 'INTERRUPTED', 'ABANDONED']
    if (status && !validStatuses.includes(status)) {
      return response.status(400).json({
        success: false,
        message: `Status must be one of: ${validStatuses.join(', ')}`,
      })
    }

    const validSessionTypes = ['FOCUS', 'SHORT_BREAK', 'LONG_BREAK']
    if (sessionType && !validSessionTypes.includes(sessionType)) {
      return response.status(400).json({
        success: false,
        message: `Session type must be one of: ${validSessionTypes.join(', ')}`,
      })
    }

    const parsedStartTime = startTime ? new Date(startTime) : new Date(Date.now() - duration * 1000)
    const parsedEndTime = endTime ? new Date(endTime) : new Date()

    let effectiveGroupId = null
    let group = null
    if (groupId !== undefined && groupId !== null && groupId !== '') {
      if (typeof groupId !== 'string' || !isValidObjectId(groupId)) {
        return response.status(400).json({
          success: false,
          message: 'Invalid groupId format',
        })
      }

      group = await StudyGroup.findById(groupId)
      if (!group) {
        return response.status(404).json({
          success: false,
          message: 'Study group not found',
        })
      }

      const membership = await Membership.findOne({
        userId,
        groupId,
        status: 'active',
      })
      if (!membership) {
        return response.status(403).json({
          success: false,
          message: 'You are not an active member of this study group',
        })
      }
      effectiveGroupId = group._id
    }

    let normalizedSubject = null
    if (subject !== undefined && subject !== null && subject !== '') {
      if (typeof subject !== 'string' || !subject.trim()) {
        return response.status(400).json({
          success: false,
          message: 'Subject must be a non-empty string',
        })
      }
      if (!group) {
        return response.status(400).json({
          success: false,
          message: 'A groupId is required when specifying a subject',
        })
      }

      const requestedSubject = subject.trim()
      const matchingSubject = (group.subjects || []).find(
        (groupSubject) =>
          typeof groupSubject === 'string' &&
          groupSubject.trim().toLowerCase() === requestedSubject.toLowerCase(),
      )
      if (!matchingSubject) {
        return response.status(400).json({
          success: false,
          message: 'Subject must belong to the selected study group',
        })
      }
      normalizedSubject = matchingSubject.trim()
    }

    if (eventId) {
      const existing = await FocusSession.findOne({ user: userId, eventId })
      if (existing) {
        return response.status(200).json({
          success: true,
          message: 'Focus session already recorded',
          data: existing,
        })
      }
    }

    const session = await FocusSession.create({
      user: userId,
      groupId: effectiveGroupId,
      subject: normalizedSubject,
      startTime: parsedStartTime,
      endTime: parsedEndTime,
      duration: Math.round(duration),
      status,
      sessionType,
      targetMinutes: Number(targetMinutes) || 25,
      notes: typeof notes === 'string' ? notes.trim() : '',
      eventId,
    })

    // Log Activity for completed focus sessions
    if (status === 'COMPLETED' && sessionType === 'FOCUS' && Math.round(duration) >= 60) {
      const minutes = Math.round(duration / 60)
      createActivity({
        userId,
        userName: request.user?.name || 'Member',
        groupId: effectiveGroupId,
        type: 'focus',
        action: `completed a ${minutes}-min focus session`,
        target: `${minutes} minutes focused`,
        targetId: session._id,
      }).catch(() => {})
    }

    return response.status(201).json({
      success: true,
      message: 'Focus session recorded successfully',
      data: session,
    })
  } catch (error) {
    // Duplicate key on { user, eventId }: the session was already created by a
    // concurrent request - return the existing copy instead of an error.
    if (error?.code === 11000) {
      const eventId =
        typeof request.body?.eventId === 'string' ? request.body.eventId.trim() : ''
      if (eventId) {
        const existing = await FocusSession.findOne({
          user: request.user?.userId,
          eventId,
        })
        if (existing) {
          return response.status(200).json({
            success: true,
            message: 'Focus session already recorded',
            data: existing,
          })
        }
      }
    }
    console.error('Record focus session error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to record focus session',
    })
  }
}

// POST /api/focus/timer  -  upsert the user's personal timer state for a room
export const saveTimerState = async (request, response) => {
  try {
    const userId = request.user?.userId
    const {
      groupId = 'personal',
      mode = 'FOCUS',
      remainingSeconds = 0,
      isRunning = false,
      focusElapsedSeconds = 0,
      sessionStartedAt = null,
      sessionTargetMinutes = 25,
      subject = null,
      sessionEventId,
    } = request.body || {}

    if (mode && !['FOCUS', 'SHORT_BREAK', 'LONG_BREAK'].includes(mode)) {
      return response.status(400).json({
        success: false,
        message: 'Mode must be one of: FOCUS, SHORT_BREAK, LONG_BREAK',
      })
    }

    if (subject !== null && subject !== undefined && typeof subject !== 'string') {
      return response.status(400).json({
        success: false,
        message: 'Subject must be a string',
      })
    }

    if (
      sessionEventId !== null &&
      sessionEventId !== undefined &&
      (typeof sessionEventId !== 'string' || !sessionEventId.trim())
    ) {
      return response.status(400).json({
        success: false,
        message: 'Session event ID must be a non-empty string',
      })
    }

    const update = {
      mode,
      remainingSeconds: Math.max(0, Math.round(Number(remainingSeconds) || 0)),
      isRunning: Boolean(isRunning),
      focusElapsedSeconds: Math.max(0, Math.round(Number(focusElapsedSeconds) || 0)),
      sessionStartedAt: sessionStartedAt ? new Date(sessionStartedAt) : null,
      sessionTargetMinutes: Number(sessionTargetMinutes) || 25,
      subject: typeof subject === 'string' ? subject.trim() || null : null,
      // Wall-clock anchor: on read, elapsed time is derived from this moment.
      lastRunningUpdatedAt: isRunning ? new Date() : null,
    }
    if (sessionEventId !== undefined) {
      update.sessionEventId = typeof sessionEventId === 'string'
        ? sessionEventId.trim() || null
        : null
    }

    const state = await FocusTimerState.findOneAndUpdate(
      { user: userId, groupId: String(groupId) },
      update,
      { new: true, upsert: true, setDefaultsOnInsert: true }
    )

    return response.status(200).json({
      success: true,
      data: state,
    })
  } catch (error) {
    console.error('Save timer state error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to save timer state',
    })
  }
}

// GET /api/focus/timer?groupId=...  -  restore timer state after refresh/reload
export const getTimerState = async (request, response) => {
  try {
    const userId = request.user?.userId
    const groupId = String(request.query.groupId || 'personal')

    const state = await FocusTimerState.findOne({ user: userId, groupId })
    if (!state) {
      return response.status(200).json({ success: true, data: null })
    }

    const data = state.toObject()
    let completedWhileAway = false

    if (state.isRunning && state.lastRunningUpdatedAt) {
      const elapsed = Math.max(0, (Date.now() - state.lastRunningUpdatedAt.getTime()) / 1000)
      const remaining = Math.max(0, Math.round(state.remainingSeconds - elapsed))

      if (remaining <= 0) {
        // Timer finished while the tab was closed/paused.
        if (state.mode === 'FOCUS') {
          data.focusElapsedSeconds = state.focusElapsedSeconds + state.remainingSeconds
        }
        data.remainingSeconds = 0
        data.isRunning = false
        completedWhileAway = true
      } else {
        data.remainingSeconds = remaining
        if (state.mode === 'FOCUS') {
          data.focusElapsedSeconds = state.focusElapsedSeconds + Math.round(elapsed)
        }
        data.isRunning = true
      }
      data.lastRunningUpdatedAt = new Date()
    }

    if (
      completedWhileAway &&
      state.mode === 'FOCUS' &&
      data.focusElapsedSeconds > 0
    ) {
      const existingEventId =
        typeof state.sessionEventId === 'string' ? state.sessionEventId.trim() : ''
      if (existingEventId) {
        data.sessionEventId = existingEventId
      } else {
        const candidateEventId = `away-${new mongoose.Types.ObjectId().toString()}`
        const persistedState = await FocusTimerState.findOneAndUpdate(
          {
            _id: state._id,
            user: userId,
            groupId,
            mode: 'FOCUS',
            isRunning: true,
            sessionStartedAt: state.sessionStartedAt || null,
            sessionEventId: null,
          },
          { $set: { sessionEventId: candidateEventId } },
          { new: true }
        )

        if (persistedState?.sessionEventId) {
          data.sessionEventId = persistedState.sessionEventId
        } else {
          const currentState = await FocusTimerState.findOne({ user: userId, groupId })
          const sameSession =
            currentState &&
            String(currentState._id) === String(state._id) &&
            new Date(currentState.sessionStartedAt || 0).getTime() ===
              new Date(state.sessionStartedAt || 0).getTime()
          const currentEventId =
            typeof currentState?.sessionEventId === 'string'
              ? currentState.sessionEventId.trim()
              : ''

          if (!sameSession || !currentEventId) {
            throw new Error('Timer state changed while preparing session recovery')
          }
          data.sessionEventId = currentEventId
        }
      }
    }

    return response.status(200).json({
      success: true,
      data: { ...data, completedWhileAway },
    })
  } catch (error) {
    console.error('Get timer state error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to fetch timer state',
    })
  }
}

// DELETE /api/focus/timer?groupId=...  -  clear persistence (reset/finish)
export const clearTimerState = async (request, response) => {
  try {
    const userId = request.user?.userId
    const groupId = String(request.query.groupId || 'personal')

    await FocusTimerState.deleteOne({ user: userId, groupId })

    return response.status(200).json({
      success: true,
      message: 'Timer state cleared',
    })
  } catch (error) {
    console.error('Clear timer state error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to clear timer state',
    })
  }
}

// GET /api/focus/sessions
export const getSessions = async (request, response) => {
  try {
    const userId = request.user?.userId
    // Phase 11: from/to lets the 365-day view pull a whole year at once
    const { groupId, limit = 20, page = 1, from, to } = request.query

    const filter = { user: userId }
    if (groupId && isValidObjectId(groupId)) {
      filter.groupId = groupId
    }
    if (from && !Number.isNaN(new Date(from).getTime())) {
      filter.startTime = { ...(filter.startTime || {}), $gte: new Date(from) }
    }
    if (to && !Number.isNaN(new Date(to).getTime())) {
      filter.startTime = { ...(filter.startTime || {}), $lte: new Date(to) }
    }

    const numLimit = Math.min(Math.max(Number(limit) || 20, 1), 400)
    const numPage = Math.max(Number(page) || 1, 1)
    const skip = (numPage - 1) * numLimit

    const [sessions, total] = await Promise.all([
      FocusSession.find(filter)
        .populate('groupId', 'name')
        .sort({ startTime: -1 })
        .skip(skip)
        .limit(numLimit),
      FocusSession.countDocuments(filter),
    ])

    return response.status(200).json({
      success: true,
      data: sessions,
      pagination: {
        total,
        page: numPage,
        limit: numLimit,
        pages: Math.ceil(total / numLimit),
      },
    })
  } catch (error) {
    console.error('Get focus sessions error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to fetch focus sessions',
    })
  }
}

// GET /api/focus/stats
export const getFocusStats = async (request, response) => {
  try {
    const userId = request.user?.userId
    const now = new Date()

    // 1. Time Boundaries
    const startOfToday = getStartOfDay(now)
    const startOfSevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const startOfThirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    // Fetch all user sessions for calculations
    const allSessions = await FocusSession.find({
      user: userId,
      sessionType: 'FOCUS',
      status: { $ne: 'ABANDONED' },
    }).sort({ startTime: 1 })

    // Aggregations
    let todaySeconds = 0
    let weeklySeconds = 0
    let monthlySeconds = 0
    let completedSessionsCount = 0

    // Set of dates string 'YYYY-MM-DD' for streak calculation
    const sessionDatesSet = new Set()

    allSessions.forEach((session) => {
      const sTime = new Date(session.startTime).getTime()
      const duration = session.duration || 0

      if (sTime >= startOfToday.getTime()) {
        todaySeconds += duration
      }
      if (sTime >= startOfSevenDaysAgo.getTime()) {
        weeklySeconds += duration
      }
      if (sTime >= startOfThirtyDaysAgo.getTime()) {
        monthlySeconds += duration
      }

      if (session.status === 'COMPLETED') {
        completedSessionsCount++
        sessionDatesSet.add(localDateKey(session.startTime))
      }
    })

    // Calculate streaks
    const uniqueDates = Array.from(sessionDatesSet).sort()
    let currentStreak = 0
    let longestStreak = 0

    if (uniqueDates.length > 0) {
      // Calculate longest streak
      let tempStreak = 1
      longestStreak = 1
      for (let i = 1; i < uniqueDates.length; i++) {
        const prev = new Date(uniqueDates[i - 1])
        const curr = new Date(uniqueDates[i])
        const diffDays = Math.round((curr - prev) / (1000 * 60 * 60 * 24))

        if (diffDays === 1) {
          tempStreak++
          longestStreak = Math.max(longestStreak, tempStreak)
        } else if (diffDays > 1) {
          tempStreak = 1
        }
      }

      // Calculate current streak
      const todayKey = now.toISOString().split('T')[0]
      const yesterdayKey = new Date(now.getTime() - 86400000).toISOString().split('T')[0]

      const hasToday = sessionDatesSet.has(todayKey)
      const hasYesterday = sessionDatesSet.has(yesterdayKey)

      if (hasToday || hasYesterday) {
        let checkDate = hasToday ? new Date(now) : new Date(now.getTime() - 86400000)
        while (true) {
          const key = localDateKey(checkDate)
          if (sessionDatesSet.has(key)) {
            currentStreak++
            checkDate = new Date(checkDate.getTime() - 86400000)
          } else {
            break
          }
        }
      }
    }

    // 7-day daily breakdown
    const dailyBreakdown = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000)
      const dateKey = localDateKey(d)
      const dayStart = getStartOfDay(d).getTime()
      const dayEnd = dayStart + 86400000

      const daySessions = allSessions.filter((s) => {
        const st = new Date(s.startTime).getTime()
        return st >= dayStart && st < dayEnd
      })

      const daySecs = daySessions.reduce((acc, curr) => acc + (curr.duration || 0), 0)

      dailyBreakdown.push({
        date: dateKey,
        dayName: d.toLocaleDateString('en-US', { weekday: 'short' }),
        focusMinutes: Math.round(daySecs / 60),
        sessionsCount: daySessions.filter((s) => s.status === 'COMPLETED').length,
      })
    }

    return response.status(200).json({
      success: true,
      data: {
        todayMinutes: Math.round(todaySeconds / 60),
        todaySeconds,
        weeklyMinutes: Math.round(weeklySeconds / 60),
        weeklySeconds,
        monthlyMinutes: Math.round(monthlySeconds / 60),
        monthlySeconds,
        totalCompletedSessions: completedSessionsCount,
        currentStreak,
        longestStreak,
        dailyBreakdown,
        recentSessions: allSessions.slice(-5).reverse(),
      },
    })
  } catch (error) {
    console.error('Get focus stats error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to calculate focus statistics',
    })
  }
}

// GET /api/focus/report?period=daily|weekly|monthly|yearly
//   &groupId=...&type=FOCUS|SHORT_BREAK|LONG_BREAK|ALL&from=ISO&to=ISO
// Aggregated time buckets derived from persisted sessions for reports,
// charts and the 365-day view. Day boundaries use the user's local timezone.
export const getFocusReport = async (request, response) => {
  try {
    const userId = request.user?.userId
    const { period = 'daily', groupId, type = 'ALL', from, to } = request.query

    const now = new Date()
    let rangeStart
    const buckets = []

    const todayStart = getStartOfDay(now)

    const pushBucket = (key, label, rangeStartTime, rangeEndTime) => {
      buckets.push({ key, label, start: new Date(rangeStartTime), end: new Date(rangeEndTime), focusSeconds: 0, breakSeconds: 0, completedCount: 0, interruptedCount: 0, totalTimeSeconds: 0 })
    }

    if (period === 'weekly') {
      // Last 8 weeks, bucketed per week (local weeks start on Monday? Use Sunday-start weeks to match calendar: Sunday-start)
      const firstWeekStart = new Date(todayStart.getTime() - 7 * 7 * 86400000)
      rangeStart = firstWeekStart
      for (let i = 0; i < 8; i++) {
        const start = new Date(firstWeekStart.getTime() + i * 7 * 86400000)
        const end = new Date(start.getTime() + 7 * 86400000)
        pushBucket(localDateKey(start), `Week of ${localDateKey(start)}`, start.getTime(), end.getTime())
      }
    } else if (period === 'monthly') {
      // Last 6 calendar months
      rangeStart = new Date(now.getFullYear(), now.getMonth() - 5, 1)
      for (let i = 5; i >= 0; i--) {
        const start = new Date(now.getFullYear(), now.getMonth() - i, 1)
        const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1)
        pushBucket(localDateKey(start), start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }), start.getTime(), end.getTime())
      }
    } else if (period === 'yearly') {
      // Every day of the current year (365 or 366 buckets) for the 365-day view
      const yearStart = new Date(now.getFullYear(), 0, 1)
      const yearEnd = new Date(now.getFullYear() + 1, 0, 1)
      rangeStart = from ? new Date(from) : yearStart
      for (let d = new Date(now.getFullYear(), 0, 1); d < yearEnd; d = new Date(d.getTime() + 86400000)) {
        const dayStart = getStartOfDay(d)
        const dayEnd = new Date(dayStart.getTime() + 86400000)
        // Handle DST by recomputing midnight rather than adding seconds blindly
        pushBucket(localDateKey(d), localDateKey(d), dayStart.getTime(), dayEnd.getTime())
      }
    } else {
      // daily: last 14 days
      rangeStart = new Date(todayStart.getTime() - 13 * 86400000)
      for (let i = 13; i >= 0; i--) {
        const d = new Date(todayStart.getTime() - i * 86400000)
        const dayStart = getStartOfDay(d)
        const dayEnd = new Date(dayStart.getTime() + 86400000)
        pushBucket(localDateKey(d), d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), dayStart.getTime(), dayEnd.getTime())
      }
    }

    const effectiveStart = from && new Date(from).getTime() > rangeStart.getTime() ? new Date(from) : rangeStart
    const effectiveEnd = to ? new Date(to) : now

    const filter = {
      user: userId,
      startTime: { $gte: effectiveStart, $lte: effectiveEnd },
    }
    if (groupId && isValidObjectId(groupId)) filter.groupId = groupId
    if (type && type !== 'ALL') filter.sessionType = type

    const sessions = await FocusSession.find(filter).sort({ startTime: 1 }).populate('groupId', 'name').lean()

    sessions.forEach((session) => {
      // Find which bucket of this period contains the session's start time
      let target = null
      for (const b of buckets) {
        const st = new Date(session.startTime).getTime()
        if (st >= new Date(b.start).getTime() && st < new Date(b.end).getTime()) {
          target = b
          break
        }
      }
      if (!target) return
      const duration = session.duration || 0
      const isFocus = session.sessionType === 'FOCUS'
      if (isFocus) target.focusSeconds += duration
      else target.breakSeconds += duration
      target.totalTimeSeconds += duration
      if (session.status === 'COMPLETED') target.completedCount++
      else if (session.status === 'INTERRUPTED') target.interruptedCount++
    })

    const totals = buckets.reduce(
      (acc, b) => {
        acc.focusSeconds += b.focusSeconds
        acc.breakSeconds += b.breakSeconds
        acc.totalTimeSeconds += b.totalTimeSeconds
        acc.completedCount += b.completedCount
        acc.interruptedCount += b.interruptedCount
        return acc
      },
      { focusSeconds: 0, breakSeconds: 0, totalTimeSeconds: 0, completedCount: 0, interruptedCount: 0 }
    )
    const finishedCount = totals.completedCount + totals.interruptedCount
    totals.completionRate = finishedCount > 0 ? Math.round((totals.completedCount / finishedCount) * 100) : 0

    return response.status(200).json({
      success: true,
      data: {
        period,
        type,
        groupId: groupId || null,
        rangeStart: effectiveStart,
        rangeEnd: effectiveEnd,
        buckets,
        totals,
      },
    })
  } catch (error) {
    console.error('Get focus report error:', error)
    return response.status(500).json({
      success: false,
      message: 'Unable to build focus report',
    })
  }
}
