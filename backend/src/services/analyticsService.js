import mongoose from 'mongoose'
import FocusSession from '../models/FocusSession.js'
import Membership from '../models/Membership.js'
import StudyGroup from '../models/StudyGroup.js'
import Task from '../models/Task.js'

const DAY_MS = 24 * 60 * 60 * 1000
const RANGE_DAYS = { '7d': 7, '30d': 30, '90d': 90 }
const FOCUS_STATUSES = ['COMPLETED', 'INTERRUPTED']

export class AnalyticsInputError extends Error {
  constructor(message) {
    super(message)
    this.name = 'AnalyticsInputError'
    this.statusCode = 400
  }
}

const utcDayStart = (date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))

const utcDateKey = (date) => {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const dateFromKey = (key) => new Date(`${key}T00:00:00.000Z`)

const addUtcDays = (date, amount) => new Date(date.getTime() + amount * DAY_MS)

const mondayStart = (date) => {
  const start = utcDayStart(date)
  const daysSinceMonday = (start.getUTCDay() + 6) % 7
  return addUtcDays(start, -daysSinceMonday)
}

const hoursFromSeconds = (seconds) => Math.round((seconds / 3600) * 100) / 100
const percentage = (part, total) => (total > 0 ? Math.round((part / total) * 10000) / 100 : 0)

export const resolveAnalyticsRange = (preset = '7d', now = new Date()) => {
  if (preset === 'all') {
    return { preset, start: null, end: now, dayCount: null }
  }

  const dayCount = RANGE_DAYS[preset]
  if (!dayCount) {
    throw new AnalyticsInputError('range must be one of: 7d, 30d, 90d, all')
  }

  const todayStart = utcDayStart(now)
  return {
    preset,
    start: addUtcDays(todayStart, -(dayCount - 1)),
    end: now,
    dayCount,
  }
}

const rangeMatch = (field, range) => ({
  [field]: {
    ...(range.start ? { $gte: range.start } : {}),
    $lt: range.end,
  },
})

const subjectExpression = {
  $let: {
    vars: { value: { $trim: { input: { $ifNull: ['$subject', ''] } } } },
    in: { $cond: [{ $eq: ['$$value', ''] }, null, '$$value'] },
  },
}

const taskStatusCounts = {
  totalTasks: { $sum: 1 },
  completedTasks: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
  pendingTasks: {
    $sum: { $cond: [{ $eq: ['$status', 'TODO'] }, 1, 0] },
  },
  inReviewTasks: { $sum: { $cond: [{ $eq: ['$status', 'REVIEW'] }, 1, 0] } },
  inProgressTasks: { $sum: { $cond: [{ $eq: ['$status', 'IN_PROGRESS'] }, 1, 0] } },
}

const taskSubjectFacets = [
  {
    $group: {
      _id: subjectExpression,
      ...taskStatusCounts,
    },
  },
]

const buildTaskPipeline = (match, memberIds = [], personalMetrics = null) => [
  { $match: match },
  {
    $facet: {
      summary: [
        ...(personalMetrics ? [{ $match: personalMetrics.ownedMatch }] : []),
        { $group: { _id: null, ...taskStatusCounts } },
      ],
      subjects: [
        ...(personalMetrics ? [{ $match: personalMetrics.ownedMatch }] : []),
        ...taskSubjectFacets,
      ],
      assigned: personalMetrics
        ? [
            { $match: { assignedTo: personalMetrics.userId } },
            { $group: { _id: null, ...taskStatusCounts } },
          ]
        : [],
      completedByUser: personalMetrics
        ? [
            {
              $match: {
                completedBy: personalMetrics.userId,
                status: 'COMPLETED',
              },
            },
            {
              $group: {
                _id: null,
                completedByUserCount: { $sum: 1 },
              },
            },
          ]
        : [],
      memberAssignments: memberIds.length
        ? [
            { $match: { assignedTo: { $in: memberIds } } },
            {
              $group: {
                _id: '$assignedTo',
                assignedTaskCount: { $sum: 1 },
                completedAssignedTaskCount: {
                  $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] },
                },
                pendingAssignedTaskCount: {
                  $sum: { $cond: [{ $eq: ['$status', 'TODO'] }, 1, 0] },
                },
                inReviewAssignedTaskCount: {
                  $sum: { $cond: [{ $eq: ['$status', 'REVIEW'] }, 1, 0] },
                },
                inProgressAssignedTaskCount: {
                  $sum: { $cond: [{ $eq: ['$status', 'IN_PROGRESS'] }, 1, 0] },
                },
              },
            },
          ]
        : [],
      completedByMember: memberIds.length
        ? [
            { $match: { completedBy: { $in: memberIds }, status: 'COMPLETED' } },
            { $group: { _id: '$completedBy', completedByCount: { $sum: 1 } } },
          ]
        : [],
    },
  },
]

const buildSessionPipeline = (
  match,
  range,
  includeMemberTotals = false,
  includeAllDays = false,
) => {
  const rangeStages = [{ $match: rangeMatch('startTime', range) }]
  const baseStartTime = {
    ...(includeAllDays || !range.start ? {} : { $gte: range.start }),
    $lt: range.end,
  }
  const groupStages = [
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$startTime', timezone: 'UTC' } },
        focusSeconds: { $sum: '$duration' },
        participantIds: {
          $addToSet: {
            $cond: [{ $gt: ['$duration', 0] }, '$user', null],
          },
        },
      },
    },
    {
      $set: {
        participantIds: {
          $filter: {
            input: '$participantIds',
            as: 'participantId',
            cond: { $ne: ['$$participantId', null] },
          },
        },
      },
    },
    { $sort: { _id: 1 } },
  ]

  return [
    { $match: { ...match, startTime: baseStartTime } },
    {
      $facet: {
        rangeDays: [...rangeStages, ...groupStages],
        allDays: includeAllDays
          ? [
              { $match: { duration: { $gt: 0 } } },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: '%Y-%m-%d',
                      date: '$startTime',
                      timezone: 'UTC',
                    },
                  },
                },
              },
              { $sort: { _id: 1 } },
            ]
          : [],
        subjects: [
          ...rangeStages,
          {
            $group: {
              _id: subjectExpression,
              focusSeconds: { $sum: '$duration' },
            },
          },
        ],
        memberTotals: includeMemberTotals
          ? [
              ...rangeStages,
              {
                $group: {
                  _id: '$user',
                  focusSeconds: { $sum: '$duration' },
                },
              },
            ]
          : [],
      },
    },
  ]
}

const emptyTaskSummary = () => ({
  totalTasks: 0,
  completedTasks: 0,
  pendingTasks: 0,
  inReviewTasks: 0,
  inProgressTasks: 0,
})

const summarizeTasks = (facetResult = {}) => ({
  ...emptyTaskSummary(),
  ...(facetResult.summary?.[0] || {}),
})

const getTaskFacets = async (match, memberIds = [], personalMetrics = null) => {
  const [result] = await Task.aggregate(buildTaskPipeline(match, memberIds, personalMetrics))
  return result || {
    summary: [],
    subjects: [],
    assigned: [],
    completedByUser: [],
    memberAssignments: [],
    completedByMember: [],
  }
}

const getSessionFacets = async (
  match,
  range,
  includeMemberTotals = false,
  includeAllDays = false,
) => {
  const [result] = await FocusSession.aggregate(
    buildSessionPipeline(match, range, includeMemberTotals, includeAllDays),
  )
  return result || { rangeDays: [], allDays: [], subjects: [], memberTotals: [] }
}

const taskSummaryResponse = (summary) => ({
  total: summary.totalTasks,
  completed: summary.completedTasks,
  pending: summary.pendingTasks,
  inReview: summary.inReviewTasks,
  inProgress: summary.inProgressTasks,
  completionPercentage: percentage(summary.completedTasks, summary.totalTasks),
})

const buildSubjectProgress = (taskRows, sessionRows) => {
  const subjects = new Map()
  const unassigned = {
    totalTasks: 0,
    completedTasks: 0,
    pendingTasks: 0,
    inReviewTasks: 0,
    inProgressTasks: 0,
    focusHours: 0,
  }

  const getEntry = (subject) => {
    if (subject === null) return unassigned
    if (!subjects.has(subject)) {
      subjects.set(subject, {
        subject,
        totalTasks: 0,
        completedTasks: 0,
        pendingTasks: 0,
        inReviewTasks: 0,
        inProgressTasks: 0,
        focusHours: 0,
      })
    }
    return subjects.get(subject)
  }

  taskRows.forEach((row) => {
    const entry = getEntry(row._id)
    entry.totalTasks = row.totalTasks || 0
    entry.completedTasks = row.completedTasks || 0
    entry.pendingTasks = row.pendingTasks || 0
    entry.inReviewTasks = row.inReviewTasks || 0
    entry.inProgressTasks = row.inProgressTasks || 0
  })

  sessionRows.forEach((row) => {
    getEntry(row._id).focusHours = hoursFromSeconds(row.focusSeconds || 0)
  })

  const toResponse = (entry) => ({
    ...entry,
    completionPercentage: percentage(entry.completedTasks, entry.totalTasks),
  })

  return {
    subjects: Array.from(subjects.values())
      .map(toResponse)
      .sort((a, b) => a.subject.localeCompare(b.subject)),
    unassigned: toResponse(unassigned),
  }
}

const buildDailyRows = (range, rangeDays, allDays) => {
  let firstDay
  let dayCount = range.dayCount
  if (range.start) {
    firstDay = range.start
  } else if (allDays.length > 0) {
    firstDay = dateFromKey(allDays[0]._id)
    dayCount = Math.floor((utcDayStart(range.end).getTime() - firstDay.getTime()) / DAY_MS) + 1
  } else {
    return { dailyRows: [], dayCount: 0 }
  }

  const totalsByDay = new Map(rangeDays.map((row) => [row._id, row]))
  const dailyRows = Array.from({ length: Math.max(dayCount || 0, 0) }, (_, index) => {
    const date = addUtcDays(firstDay, index)
    const key = utcDateKey(date)
    const aggregate = totalsByDay.get(key)
    return {
      date: key,
      focusHours: hoursFromSeconds(aggregate?.focusSeconds || 0),
      focusSeconds: aggregate?.focusSeconds || 0,
      activeParticipants: aggregate?.participantIds?.length || 0,
    }
  })
  return { dailyRows, dayCount }
}

const buildWeeklyRows = (dailyRows) => {
  const weeks = new Map()
  dailyRows.forEach((day) => {
    const weekStart = utcDateKey(mondayStart(dateFromKey(day.date)))
    if (!weeks.has(weekStart)) weeks.set(weekStart, { weekStart, focusSeconds: 0 })
    weeks.get(weekStart).focusSeconds += day.focusSeconds
  })
  return Array.from(weeks.values()).map((week) => ({
    weekStart: week.weekStart,
    focusHours: hoursFromSeconds(week.focusSeconds),
  }))
}

const calculateStreaks = (allDays, now) => {
  const dates = allDays.map((row) => row._id)
  if (dates.length === 0) return { currentStreak: 0, longestStreak: 0 }

  let longestStreak = 1
  let currentRun = 1
  for (let index = 1; index < dates.length; index += 1) {
    const difference =
      (dateFromKey(dates[index]).getTime() - dateFromKey(dates[index - 1]).getTime()) / DAY_MS
    currentRun = difference === 1 ? currentRun + 1 : 1
    longestStreak = Math.max(longestStreak, currentRun)
  }

  const activeDates = new Set(dates)
  const today = utcDateKey(now)
  const yesterday = utcDateKey(addUtcDays(utcDayStart(now), -1))
  let currentStreak = 0
  let cursor = activeDates.has(today) ? utcDayStart(now) : dateFromKey(yesterday)
  if (activeDates.has(utcDateKey(cursor))) {
    while (activeDates.has(utcDateKey(cursor))) {
      currentStreak += 1
      cursor = addUtcDays(cursor, -1)
    }
  }

  return { currentStreak, longestStreak }
}

const getActiveGroup = async (groupId, userId) => {
  if (!mongoose.isValidObjectId(groupId)) {
    throw new AnalyticsInputError('Invalid groupId format')
  }

  const group = await StudyGroup.findById(groupId).select('name').lean()
  if (!group) {
    const error = new Error('Study group not found')
    error.statusCode = 404
    throw error
  }

  const memberships = await Membership.find({ groupId, status: 'active' })
    .populate('userId', 'name profilePhoto')
    .lean()
  const isActiveMember = memberships.some(
    (entry) => String(entry.userId?._id || entry.userId) === String(userId),
  )
  if (!isActiveMember) {
    const error = new Error('You are not an active member of this study group')
    error.statusCode = 403
    throw error
  }

  const members = memberships
    .filter((entry) => entry.userId)
    .map((entry) => ({
      userId: entry.userId._id,
      name: entry.userId.name,
      profilePhoto: entry.userId.profilePhoto || null,
    }))

  return { group, members, memberIds: members.map((member) => member.userId) }
}

const personalTaskMatch = (userId, groupIds) => ({
  groupId: { $in: groupIds },
  $or: [
    { assignedTo: userId },
    { assignedTo: null, createdBy: userId },
  ],
})

const groupTaskMatch = (groupId, memberIds) => ({
  groupId,
  $or: [
    { assignedTo: { $in: memberIds } },
    { assignedTo: null, createdBy: { $in: memberIds } },
  ],
})

const personalFocusMatch = (userId) => ({
  user: userId,
  sessionType: 'FOCUS',
  status: { $in: FOCUS_STATUSES },
})

const groupFocusMatch = (groupId, memberIds) => ({
  groupId,
  user: { $in: memberIds },
  sessionType: 'FOCUS',
  status: { $in: FOCUS_STATUSES },
})

const nowMeta = (range, now) => ({
  range: range.preset,
  timezone: 'UTC',
  startInclusive: range.start,
  endExclusive: range.end,
  taskCountsAsOf: now,
  interruptedSessions: 'Included as partial focus time; ABANDONED sessions are excluded.',
})

export const getPersonalAnalytics = async (userId, preset = '7d') => {
  const now = new Date()
  const range = resolveAnalyticsRange(preset, now)
  const memberships = await Membership.find({ userId, status: 'active' }).select('groupId').lean()
  const groupIds = memberships.map((membership) => membership.groupId)

  const [taskFacets, sessionFacets] = await Promise.all([
    getTaskFacets(
      { groupId: { $in: groupIds } },
      [],
      { ownedMatch: personalTaskMatch(userId, groupIds), userId },
    ),
    getSessionFacets(personalFocusMatch(userId), range, false, true),
  ])
  const summary = summarizeTasks(taskFacets)
  const assignedSummary = summarizeTasks({ summary: taskFacets.assigned })
  const { dailyRows, dayCount } = buildDailyRows(range, sessionFacets.rangeDays, sessionFacets.allDays)
  const totalSeconds = sessionFacets.rangeDays.reduce((sum, day) => sum + day.focusSeconds, 0)
  const subjectProgress = buildSubjectProgress(taskFacets.subjects, [])

  return {
    ...nowMeta(range, now),
    focus: {
      totalHours: hoursFromSeconds(totalSeconds),
      averageDailyHours: dayCount > 0 ? hoursFromSeconds(totalSeconds / dayCount) : 0,
      activeStudyDays: dailyRows.filter((day) => day.focusSeconds > 0).length,
      ...calculateStreaks(sessionFacets.allDays, now),
      dailyBreakdown: dailyRows.map(({ date, focusHours }) => ({ date, focusHours })),
      weeklyBreakdown: buildWeeklyRows(dailyRows),
    },
    tasks: {
      ...taskSummaryResponse(summary),
      assigned: taskSummaryResponse(assignedSummary),
      completedByUser: taskFacets.completedByUser?.[0]?.completedByUserCount || 0,
      subjectProgress: subjectProgress.subjects,
      unassignedSubject: subjectProgress.unassigned,
    },
  }
}

const buildMemberStats = (members, taskFacets, sessionFacets) => {
  const assignedByMember = new Map(
    taskFacets.memberAssignments.map((row) => [String(row._id), row]),
  )
  const completedByMember = new Map(
    taskFacets.completedByMember.map((row) => [String(row._id), row.completedByCount]),
  )
  const focusByMember = new Map(
    sessionFacets.memberTotals.map((row) => [String(row._id), row.focusSeconds]),
  )

  return members.map((member) => {
    const id = String(member.userId)
    const assigned = assignedByMember.get(id) || {
      assignedTaskCount: 0,
      completedAssignedTaskCount: 0,
      pendingAssignedTaskCount: 0,
      inReviewAssignedTaskCount: 0,
      inProgressAssignedTaskCount: 0,
    }
    return {
      userId: id,
      name: member.name,
      profilePhoto: member.profilePhoto,
      focusHours: hoursFromSeconds(focusByMember.get(id) || 0),
      tasks: {
        assigned: assigned.assignedTaskCount,
        completedAssigned: assigned.completedAssignedTaskCount,
        pendingAssigned: assigned.pendingAssignedTaskCount,
        inReviewAssigned: assigned.inReviewAssignedTaskCount,
        inProgressAssigned: assigned.inProgressAssignedTaskCount,
        completedByMember: completedByMember.get(id) || 0,
        completionPercentage: percentage(
          assigned.completedAssignedTaskCount,
          assigned.assignedTaskCount,
        ),
      },
    }
  })
}

export const getGroupAnalytics = async (userId, groupId, preset = '7d') => {
  const now = new Date()
  const range = resolveAnalyticsRange(preset, now)
  const { group, members, memberIds } = await getActiveGroup(groupId, userId)
  const [taskFacets, sessionFacets] = await Promise.all([
    getTaskFacets(groupTaskMatch(group._id, memberIds), memberIds),
    getSessionFacets(groupFocusMatch(group._id, memberIds), range, true, range.preset === 'all'),
  ])
  const summary = summarizeTasks(taskFacets)
  const { dailyRows, dayCount } = buildDailyRows(range, sessionFacets.rangeDays, sessionFacets.allDays)
  const totalSeconds = sessionFacets.rangeDays.reduce((sum, day) => sum + day.focusSeconds, 0)
  const subjectProgress = buildSubjectProgress(taskFacets.subjects, sessionFacets.subjects)

  return {
    ...nowMeta(range, now),
    group: { id: String(group._id), name: group.name },
    focus: {
      totalHours: hoursFromSeconds(totalSeconds),
      averageDailyHours: dayCount > 0 ? hoursFromSeconds(totalSeconds / dayCount) : 0,
      dailyStudyActivity: dailyRows.map(({ date, focusHours, activeParticipants }) => ({
        date,
        focusHours,
        activeParticipants,
      })),
    },
    participants: {
      activeCount: members.length,
      members: buildMemberStats(members, taskFacets, sessionFacets),
    },
    tasks: {
      ...taskSummaryResponse(summary),
      subjectProgress: subjectProgress.subjects,
      unassignedSubject: subjectProgress.unassigned,
    },
  }
}

export const getSubjectAnalytics = async (userId, preset = '7d', groupId = null) => {
  const now = new Date()
  const range = resolveAnalyticsRange(preset, now)
  let taskMatch
  let sessionMatch
  let scope = { type: 'personal' }

  if (groupId) {
    const { group, memberIds } = await getActiveGroup(groupId, userId)
    taskMatch = groupTaskMatch(group._id, memberIds)
    sessionMatch = groupFocusMatch(group._id, memberIds)
    scope = { type: 'group', groupId: String(group._id), groupName: group.name }
  } else {
    const memberships = await Membership.find({ userId, status: 'active' }).select('groupId').lean()
    taskMatch = personalTaskMatch(userId, memberships.map((membership) => membership.groupId))
    sessionMatch = personalFocusMatch(userId)
  }

  const [taskFacets, sessionFacets] = await Promise.all([
    getTaskFacets(taskMatch),
    getSessionFacets(sessionMatch, range),
  ])
  const subjectProgress = buildSubjectProgress(taskFacets.subjects, sessionFacets.subjects)

  return {
    ...nowMeta(range, now),
    scope,
    subjects: subjectProgress.subjects,
    unassignedSubject: subjectProgress.unassigned,
  }
}

const parseWeekStart = (input, now) => {
  if (input === undefined || input === '') return mondayStart(now)
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    throw new AnalyticsInputError('weekStart must be a date in YYYY-MM-DD format')
  }
  const parsed = dateFromKey(input)
  if (utcDateKey(parsed) !== input) {
    throw new AnalyticsInputError('weekStart must be a valid calendar date')
  }
  return mondayStart(parsed)
}

export const getWeeklyAnalytics = async (userId, weekStartInput, groupId = null) => {
  const now = new Date()
  const start = parseWeekStart(weekStartInput, now)
  const end = addUtcDays(start, 7)
  const queryEnd = end < now ? end : now
  const range = { preset: 'week', start, end: queryEnd, dayCount: 7 }
  let taskMatch
  let sessionMatch
  let scope = { type: 'personal' }

  if (groupId) {
    const { group, memberIds } = await getActiveGroup(groupId, userId)
    taskMatch = groupTaskMatch(group._id, memberIds)
    sessionMatch = groupFocusMatch(group._id, memberIds)
    scope = { type: 'group', groupId: String(group._id), groupName: group.name }
  } else {
    const memberships = await Membership.find({ userId, status: 'active' }).select('groupId').lean()
    taskMatch = personalTaskMatch(userId, memberships.map((membership) => membership.groupId))
    sessionMatch = personalFocusMatch(userId)
  }

  const [sessionFacets, completedByDay] = await Promise.all([
    getSessionFacets(sessionMatch, range),
    Task.aggregate([
      {
        $match: {
          ...taskMatch,
          status: 'COMPLETED',
          completedAt: { $gte: start, $lt: queryEnd },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$completedAt', timezone: 'UTC' } },
          completedTasks: { $sum: 1 },
        },
      },
    ]),
  ])
  const { dailyRows } = buildDailyRows(range, sessionFacets.rangeDays, [])
  const tasksByDay = new Map(completedByDay.map((row) => [row._id, row.completedTasks]))
  const dailyBreakdown = dailyRows.map((day) => ({
    date: day.date,
    focusHours: day.focusHours,
    completedTasks: tasksByDay.get(day.date) || 0,
  }))
  const totalFocusSeconds = sessionFacets.rangeDays.reduce((sum, day) => sum + day.focusSeconds, 0)
  const totalCompletedTasks = dailyBreakdown.reduce((sum, day) => sum + day.completedTasks, 0)
  const elapsedDays = Math.min(
    7,
    Math.max(0, Math.ceil((queryEnd.getTime() - start.getTime()) / DAY_MS)),
  )

  return {
    scope,
    timezone: 'UTC',
    weekStart: utcDateKey(start),
    weekEndExclusive: end,
    dailyBreakdown,
    totals: {
      focusHours: hoursFromSeconds(totalFocusSeconds),
      completedTasks: totalCompletedTasks,
    },
    averages: {
      dailyFocusHours: elapsedDays > 0 ? hoursFromSeconds(totalFocusSeconds / elapsedDays) : 0,
      dailyCompletedTasks: elapsedDays > 0 ? Math.round((totalCompletedTasks / elapsedDays) * 100) / 100 : 0,
      daysIncluded: elapsedDays,
    },
    interruptedSessions: 'Included as partial focus time; ABANDONED sessions are excluded.',
  }
}

export default {
  getPersonalAnalytics,
  getGroupAnalytics,
  getSubjectAnalytics,
  getWeeklyAnalytics,
}
