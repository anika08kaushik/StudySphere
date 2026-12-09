import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import mongoose from 'mongoose'

const taskAggregate = jest.fn()
const focusAggregate = jest.fn()
const membershipFind = jest.fn()
const groupFindById = jest.fn()

jest.unstable_mockModule('../src/models/Task.js', () => ({
  default: { aggregate: taskAggregate },
}))
jest.unstable_mockModule('../src/models/FocusSession.js', () => ({
  default: { aggregate: focusAggregate },
}))
jest.unstable_mockModule('../src/models/Membership.js', () => ({
  default: { find: membershipFind },
}))
jest.unstable_mockModule('../src/models/StudyGroup.js', () => ({
  default: { findById: groupFindById },
}))

const {
  getGroupAnalytics,
  getPersonalAnalytics,
  getSubjectAnalytics,
  getWeeklyAnalytics,
} = await import('../src/services/analyticsService.js')

const userA = new mongoose.Types.ObjectId()
const userB = new mongoose.Types.ObjectId()
const pendingUser = new mongoose.Types.ObjectId()
const blockedUser = new mongoose.Types.ObjectId()
const inactiveUser = new mongoose.Types.ObjectId()
const groupId = new mongoose.Types.ObjectId()
const fixedNow = new Date('2025-03-12T10:00:00.000Z')
const dateKeyAtOffset = (days) => {
  const date = new Date('2025-03-12T00:00:00.000Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const emptyTaskFacets = () => ({
  summary: [],
  subjects: [],
  assigned: [],
  completedByUser: [],
  memberAssignments: [],
  completedByMember: [],
})

const emptySessionFacets = () => ({
  rangeDays: [],
  allDays: [],
  subjects: [],
  memberTotals: [],
})

const member = (userId, name, status = 'active') => ({
  userId: { _id: userId, name, profilePhoto: null },
  groupId,
  status,
})

let membershipRecords
let taskFacets
let sessionFacets

describe('Advanced study analytics', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    membershipRecords = [
      member(userA, 'Active A'),
      member(userB, 'Active B'),
      member(pendingUser, 'Pending', 'pending'),
      member(blockedUser, 'Blocked', 'blocked'),
      member(inactiveUser, 'Inactive', 'inactive'),
    ]
    taskFacets = emptyTaskFacets()
    sessionFacets = emptySessionFacets()

    groupFindById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ _id: groupId, name: 'Analytics Group' }),
    })
    membershipFind.mockImplementation((query) => {
      const rows = membershipRecords.filter((entry) => {
        if (entry.status !== query.status) return false
        if (query.groupId && String(entry.groupId) !== String(query.groupId)) return false
        if (query.userId && String(entry.userId._id) !== String(query.userId)) return false
        return true
      })
      return {
        populate() {
          return this
        },
        select() {
          return this
        },
        lean: jest.fn().mockResolvedValue(rows),
      }
    })
    taskAggregate.mockImplementation(async (pipeline) => {
      if (pipeline[0]?.$match?.completedAt) return []
      return [taskFacets]
    })
    focusAggregate.mockImplementation(async () => [sessionFacets])
  })

  it("isolates personal analytics to the caller's groups, tasks, and focus sessions", async () => {
    taskFacets = {
      ...emptyTaskFacets(),
      summary: [{ totalTasks: 2, completedTasks: 1, pendingTasks: 1, inProgressTasks: 0 }],
      assigned: [{ totalTasks: 1, completedTasks: 1, pendingTasks: 0, inProgressTasks: 0 }],
    }
    const today = new Date().toISOString().slice(0, 10)
    sessionFacets = {
      ...emptySessionFacets(),
      rangeDays: [{ _id: today, focusSeconds: 3600, participantIds: [userA] }],
      allDays: [{ _id: today }],
    }

    const result = await getPersonalAnalytics(userA, '7d')
    const taskPipeline = taskAggregate.mock.calls[0][0]
    const focusMatch = focusAggregate.mock.calls[0][0][0].$match
    const personalTaskMatch = taskPipeline[1].$facet.summary[0].$match

    expect(result.focus.totalHours).toBe(1)
    expect(result.tasks.total).toBe(2)
    expect(taskPipeline[0].$match.groupId.$in).toEqual([groupId])
    expect(String(focusMatch.user)).toBe(String(userA))
    expect(String(focusMatch.user)).not.toBe(String(userB))
    expect(personalTaskMatch.$or).toEqual([
      { assignedTo: userA },
      { assignedTo: null, createdBy: userA },
    ])
  })

  it('aggregates group focus and task statistics across all active members', async () => {
    taskFacets = {
      ...emptyTaskFacets(),
      summary: [{ totalTasks: 3, completedTasks: 1, pendingTasks: 1, inProgressTasks: 1 }],
      memberAssignments: [
        { _id: userA, assignedTaskCount: 2, completedAssignedTaskCount: 1 },
        { _id: userB, assignedTaskCount: 1, completedAssignedTaskCount: 0 },
      ],
      completedByMember: [{ _id: userB, completedByCount: 1 }],
    }
    const today = new Date().toISOString().slice(0, 10)
    sessionFacets = {
      ...emptySessionFacets(),
      rangeDays: [{ _id: today, focusSeconds: 5400, participantIds: [userA, userB] }],
      memberTotals: [
        { _id: userA, focusSeconds: 3600 },
        { _id: userB, focusSeconds: 1800 },
      ],
    }

    const result = await getGroupAnalytics(userA, groupId, '7d')

    expect(result.focus.totalHours).toBe(1.5)
    expect(result.participants.activeCount).toBe(2)
    expect(result.participants.members.map((entry) => entry.userId)).toEqual([
      String(userA),
      String(userB),
    ])
    expect(result.tasks.total).toBe(3)
  })

  it('builds all-time group daily activity and average from multiple active study dates', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(fixedNow)

    const firstStudyDate = dateKeyAtOffset(-2)
    const today = dateKeyAtOffset(0)
    sessionFacets = {
      ...emptySessionFacets(),
      rangeDays: [
        { _id: firstStudyDate, focusSeconds: 10800, participantIds: [userA, userB] },
        { _id: today, focusSeconds: 10800, participantIds: [userA] },
      ],
      allDays: [{ _id: firstStudyDate }, { _id: today }],
      memberTotals: [
        { _id: userA, focusSeconds: 14400 },
        { _id: userB, focusSeconds: 7200 },
      ],
    }

    const result = await getGroupAnalytics(userA, groupId, 'all')
    const focusPipeline = focusAggregate.mock.calls[0][0]

    expect(focusPipeline[0].$match).toEqual({
      groupId,
      user: { $in: [userA, userB] },
      sessionType: 'FOCUS',
      status: { $in: ['COMPLETED', 'INTERRUPTED'] },
      startTime: { $lt: fixedNow },
    })
    expect(focusPipeline[1].$facet.allDays[0]).toEqual({
      $match: { duration: { $gt: 0 } },
    })
    expect(result.focus.totalHours).toBe(6)
    expect(result.focus.averageDailyHours).toBe(2)
    expect(result.focus.dailyStudyActivity).toEqual([
      { date: firstStudyDate, focusHours: 3, activeParticipants: 2 },
      { date: dateKeyAtOffset(-1), focusHours: 0, activeParticipants: 0 },
      { date: today, focusHours: 3, activeParticipants: 1 },
    ])
  })

  it('returns zero all-time group focus metrics and no fabricated activity for empty data', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(fixedNow)
    sessionFacets = emptySessionFacets()

    const result = await getGroupAnalytics(userA, groupId, 'all')

    expect(result.focus.totalHours).toBe(0)
    expect(result.focus.averageDailyHours).toBe(0)
    expect(result.focus.dailyStudyActivity).toEqual([])
    expect(result.participants.activeCount).toBe(2)
  })

  it('preserves finite group date ranges and does not request the all-days facet', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(fixedNow)
    const today = dateKeyAtOffset(0)
    const expectedDayCounts = { '7d': 7, '30d': 30, '90d': 90 }

    for (const [range, dayCount] of Object.entries(expectedDayCounts)) {
      sessionFacets = {
        ...emptySessionFacets(),
        rangeDays: [{ _id: today, focusSeconds: 3600, participantIds: [userA] }],
      }

      const result = await getGroupAnalytics(userA, groupId, range)
      const focusPipeline = focusAggregate.mock.calls[focusAggregate.mock.calls.length - 1][0]

      expect(result.focus.dailyStudyActivity).toHaveLength(dayCount)
      expect(result.focus.dailyStudyActivity[dayCount - 1]).toEqual({
        date: today,
        focusHours: 1,
        activeParticipants: 1,
      })
      expect(result.focus.averageDailyHours).toBe(
        Math.round((1 / dayCount) * 100) / 100,
      )
      expect(focusPipeline[1].$facet.allDays).toEqual([])
    }
  })

  it('counts only positive-duration focus sessions as daily group participants', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const sessions = [
      { user: userA, duration: 0, status: 'COMPLETED' },
      { user: userB, duration: 1800, status: 'INTERRUPTED' },
    ]
    const positiveDurationSessions = sessions.filter((session) => session.duration > 0)
    sessionFacets = {
      ...emptySessionFacets(),
      rangeDays: [{
        _id: today,
        focusSeconds: sessions.reduce((total, session) => total + session.duration, 0),
        participantIds: [...new Set(positiveDurationSessions.map((session) => session.user))],
      }],
      memberTotals: [{ _id: userB, focusSeconds: 1800 }],
    }

    const result = await getGroupAnalytics(userA, groupId, '7d')
    const focusPipeline = focusAggregate.mock.calls[0][0]
    const rangeStages = focusPipeline[1].$facet.rangeDays
    const dailyGroup = rangeStages.find((stage) => stage.$group).$group

    expect(focusPipeline[0].$match).toMatchObject({
      groupId,
      user: { $in: [userA, userB] },
      sessionType: 'FOCUS',
      status: { $in: ['COMPLETED', 'INTERRUPTED'] },
    })
    expect(dailyGroup.focusSeconds).toEqual({ $sum: '$duration' })
    expect(dailyGroup.participantIds).toEqual({
      $addToSet: {
        $cond: [{ $gt: ['$duration', 0] }, '$user', null],
      },
    })
    expect(rangeStages.some((stage) => stage.$set?.participantIds?.$filter)).toBe(true)
    expect(result.focus.dailyStudyActivity).toContainEqual({
      date: today,
      focusHours: 0.5,
      activeParticipants: 1,
    })
    expect(result.participants.members.find((entry) => entry.userId === String(userA)).focusHours).toBe(0)
    expect(result.participants.members.find((entry) => entry.userId === String(userB)).focusHours).toBe(0.5)
  })

  it('uses the same active-member task eligibility for group, subject, and weekly analytics', async () => {
    await getGroupAnalytics(userA, groupId, '7d')
    await getSubjectAnalytics(userA, '7d', groupId)
    await getWeeklyAnalytics(userA, undefined, groupId)

    const activeIds = [userA, userB]
    const taskMatches = taskAggregate.mock.calls.map(([pipeline]) => pipeline[0].$match)
    const isEligible = (task) => {
      const assignedToActiveMember =
        task.assignedTo && activeIds.some((id) => String(id) === String(task.assignedTo))
      const unassignedAndCreatedByActiveMember =
        !task.assignedTo && activeIds.some((id) => String(id) === String(task.createdBy))
      return String(task.groupId) === String(groupId) &&
        (assignedToActiveMember || unassignedAndCreatedByActiveMember)
    }

    for (const match of taskMatches) {
      expect(String(match.groupId)).toBe(String(groupId))
      expect(match.$or).toEqual([
        { assignedTo: { $in: activeIds } },
        { assignedTo: null, createdBy: { $in: activeIds } },
      ])
    }
    expect(isEligible({ groupId, assignedTo: userA, createdBy: inactiveUser })).toBe(true)
    expect(isEligible({ groupId, assignedTo: null, createdBy: userB })).toBe(true)
    expect(isEligible({ groupId, assignedTo: pendingUser, createdBy: userA })).toBe(false)
    expect(isEligible({ groupId, assignedTo: blockedUser, createdBy: userB })).toBe(false)
    expect(isEligible({ groupId, assignedTo: inactiveUser, createdBy: userA })).toBe(false)
    expect(isEligible({ groupId, assignedTo: null, createdBy: inactiveUser })).toBe(false)
  })

  it('rejects group analytics requests from users without active membership', async () => {
    membershipRecords = [member(userB, 'Active B')]

    await expect(getGroupAnalytics(userA, groupId, '7d')).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(taskAggregate).not.toHaveBeenCalled()
    expect(focusAggregate).not.toHaveBeenCalled()
  })

  it('converts stored focus seconds to response hours', async () => {
    const today = new Date().toISOString().slice(0, 10)
    sessionFacets = {
      ...emptySessionFacets(),
      rangeDays: [{ _id: today, focusSeconds: 5400, participantIds: [userA] }],
      allDays: [{ _id: today }],
    }

    const result = await getPersonalAnalytics(userA, '7d')

    expect(result.focus.totalHours).toBe(1.5)
  })

  it('separates assignment-based counts from tasks completed by the caller', async () => {
    taskFacets = {
      ...emptyTaskFacets(),
      summary: [{ totalTasks: 3, completedTasks: 2, pendingTasks: 1, inProgressTasks: 0 }],
      assigned: [{ totalTasks: 2, completedTasks: 1, pendingTasks: 1, inProgressTasks: 0 }],
      completedByUser: [{ completedByUserCount: 2 }],
    }

    const result = await getPersonalAnalytics(userA, '7d')
    const pipeline = taskAggregate.mock.calls[0][0]

    expect(result.tasks.assigned).toEqual({
      total: 2,
      completed: 1,
      pending: 1,
      inReview: 0,
      inProgress: 0,
      completionPercentage: 50,
    })
    expect(result.tasks.completedByUser).toBe(2)
    expect(result.tasks.total).toBe(3)
    expect(pipeline[1].$facet.assigned[0].$match).toEqual({ assignedTo: userA })
    expect(pipeline[1].$facet.completedByUser[0].$match).toEqual({
      completedBy: userA,
      status: 'COMPLETED',
    })
  })

  it('counts TODO, IN_PROGRESS, REVIEW, and COMPLETED separately in personal and group analytics', async () => {
    const statusCounts = {
      totalTasks: 4,
      completedTasks: 1,
      pendingTasks: 1,
      inReviewTasks: 1,
      inProgressTasks: 1,
    }
    taskFacets = {
      ...emptyTaskFacets(),
      summary: [statusCounts],
      assigned: [statusCounts],
      subjects: [{ _id: 'Mathematics', ...statusCounts }],
      memberAssignments: [{
        _id: userA,
        assignedTaskCount: 4,
        completedAssignedTaskCount: 1,
        pendingAssignedTaskCount: 1,
        inReviewAssignedTaskCount: 1,
        inProgressAssignedTaskCount: 1,
      }],
    }

    const personal = await getPersonalAnalytics(userA, '7d')
    const personalFacets = taskAggregate.mock.calls[0][0][1].$facet
    const personalStatusGroup = personalFacets.summary.find((stage) => stage.$group).$group
    const assignedStatusGroup = personalFacets.assigned.find((stage) => stage.$group).$group
    const subjectStatusGroup = personalFacets.subjects.find((stage) => stage.$group).$group
    const expectedTaskCounts = {
      total: 4,
      completed: 1,
      pending: 1,
      inReview: 1,
      inProgress: 1,
      completionPercentage: 25,
    }

    for (const [field, status] of [
      ['pendingTasks', 'TODO'],
      ['inReviewTasks', 'REVIEW'],
      ['inProgressTasks', 'IN_PROGRESS'],
      ['completedTasks', 'COMPLETED'],
    ]) {
      const expectedCount = { $sum: { $cond: [{ $eq: ['$status', status] }, 1, 0] } }
      expect(personalStatusGroup[field]).toEqual(expectedCount)
      expect(assignedStatusGroup[field]).toEqual(expectedCount)
      expect(subjectStatusGroup[field]).toEqual(expectedCount)
    }
    expect(personalStatusGroup.totalTasks).toEqual({ $sum: 1 })
    expect(personal.tasks).toMatchObject(expectedTaskCounts)
    expect(personal.tasks.assigned).toEqual(expectedTaskCounts)
    expect(personal.tasks.subjectProgress[0]).toMatchObject({
      totalTasks: 4,
      completedTasks: 1,
      pendingTasks: 1,
      inReviewTasks: 1,
      inProgressTasks: 1,
      completionPercentage: 25,
    })

    const group = await getGroupAnalytics(userA, groupId, '7d')
    const groupFacets = taskAggregate.mock.calls[1][0][1].$facet
    const groupStatusGroup = groupFacets.summary.find((stage) => stage.$group).$group
    const memberAssignmentGroup = groupFacets.memberAssignments.find((stage) => stage.$group).$group
    expect(groupStatusGroup.inReviewTasks).toEqual({
      $sum: { $cond: [{ $eq: ['$status', 'REVIEW'] }, 1, 0] },
    })
    expect(memberAssignmentGroup.inReviewAssignedTaskCount).toEqual({
      $sum: { $cond: [{ $eq: ['$status', 'REVIEW'] }, 1, 0] },
    })
    expect(group.tasks).toMatchObject(expectedTaskCounts)
    expect(group.participants.members[0].tasks).toMatchObject({
      assigned: 4,
      completedAssigned: 1,
      pendingAssigned: 1,
      inReviewAssigned: 1,
      inProgressAssigned: 1,
      completionPercentage: 25,
    })
  })

  it('reports stored subject values and keeps unassigned tasks and focus separate', async () => {
    taskFacets = {
      ...emptyTaskFacets(),
      subjects: [
        {
          _id: 'Mathematics',
          totalTasks: 2,
          completedTasks: 1,
          pendingTasks: 1,
          inProgressTasks: 0,
        },
        {
          _id: null,
          totalTasks: 1,
          completedTasks: 0,
          pendingTasks: 1,
          inProgressTasks: 0,
        },
      ],
    }
    sessionFacets = {
      ...emptySessionFacets(),
      subjects: [
        { _id: 'Mathematics', focusSeconds: 3600 },
        { _id: null, focusSeconds: 1800 },
      ],
    }

    const result = await getSubjectAnalytics(userA, '7d', groupId)

    expect(result.subjects).toEqual([
      {
        subject: 'Mathematics',
        totalTasks: 2,
        completedTasks: 1,
        pendingTasks: 1,
        inReviewTasks: 0,
        inProgressTasks: 0,
        focusHours: 1,
        completionPercentage: 50,
      },
    ])
    expect(result.unassignedSubject.totalTasks).toBe(1)
    expect(result.unassignedSubject.focusHours).toBe(0.5)
  })

  it('filters date ranges and returns zero-safe values for empty datasets', async () => {
    const sevenDayResult = await getPersonalAnalytics(userA, '7d')
    const thirtyDayResult = await getPersonalAnalytics(userA, '30d')
    const allTimeResult = await getPersonalAnalytics(userA, 'all')
    const pipelines = focusAggregate.mock.calls.map(([pipeline]) => pipeline)
    const startFor = (pipeline) => pipeline[1].$facet.rangeDays[0].$match.startTime.$gte

    expect(startFor(pipelines[0]).getTime() - startFor(pipelines[1]).getTime())
      .toBe(23 * 24 * 60 * 60 * 1000)
    expect(pipelines[2][1].$facet.rangeDays[0].$match.startTime.$gte).toBeUndefined()
    expect(sevenDayResult.focus.dailyBreakdown).toHaveLength(7)
    expect(thirtyDayResult.tasks.total).toBe(0)
    expect(allTimeResult.focus.totalHours).toBe(0)
    expect(allTimeResult.tasks.assigned.completionPercentage).toBe(0)
  })

  it('does not count zero-duration focus sessions as study days or streaks', async () => {
    const today = new Date().toISOString().slice(0, 10)
    sessionFacets = {
      ...emptySessionFacets(),
      rangeDays: [{ _id: today, focusSeconds: 0, participantIds: [userA] }],
      allDays: [],
    }

    const result = await getPersonalAnalytics(userA, '7d')
    const allDaysPipeline = focusAggregate.mock.calls[0][0][1].$facet.allDays

    expect(result.focus.activeStudyDays).toBe(0)
    expect(result.focus.currentStreak).toBe(0)
    expect(result.focus.longestStreak).toBe(0)
    expect(focusAggregate.mock.calls[0][0][0].$match).toEqual({
      user: userA,
      sessionType: 'FOCUS',
      status: { $in: ['COMPLETED', 'INTERRUPTED'] },
      startTime: expect.any(Object),
    })
    expect(allDaysPipeline[0]).toEqual({ $match: { duration: { $gt: 0 } } })
  })
})
