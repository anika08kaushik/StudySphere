import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import mongoose from 'mongoose'

const timerFindOne = jest.fn()
const timerFindOneAndUpdate = jest.fn()
const sessionFindOne = jest.fn()
const sessionCreate = jest.fn()
const groupFindById = jest.fn()
const membershipFindOne = jest.fn()
const createActivity = jest.fn()

jest.unstable_mockModule('../src/models/FocusTimerState.js', () => ({
  default: {
    findOne: timerFindOne,
    findOneAndUpdate: timerFindOneAndUpdate,
  },
}))
jest.unstable_mockModule('../src/models/FocusSession.js', () => ({
  default: {
    findOne: sessionFindOne,
    create: sessionCreate,
  },
}))
jest.unstable_mockModule('../src/models/StudyGroup.js', () => ({
  default: { findById: groupFindById },
}))
jest.unstable_mockModule('../src/models/Membership.js', () => ({
  default: { findOne: membershipFindOne },
}))
jest.unstable_mockModule('../src/services/activityService.js', () => ({
  createActivity,
}))

const { getTimerState, recordSession } =
  await import('../src/controllers/focusController.js')
const {
  recoverCompletedFocusSession,
  createFocusTimerStateQueue,
  resetFocusSessionTracking,
  restoreFocusSessionTracking,
  startFocusSessionTracking,
} =
  await import('../../frontend/src/services/focusSessionPayload.js')

const userId = new mongoose.Types.ObjectId().toString()
const groupId = new mongoose.Types.ObjectId().toString()
const timerGroupId = 'focus-room'
let timerState
let sessions
let successfulWrites

const copyTimerState = (state) => {
  if (!state) return null
  const data = { ...state }
  delete data.toObject
  return { ...data, toObject: () => ({ ...data }) }
}

const makeTimerState = (overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  user: userId,
  groupId: timerGroupId,
  mode: 'FOCUS',
  isRunning: true,
  remainingSeconds: 30,
  focusElapsedSeconds: 1200,
  lastRunningUpdatedAt: new Date(Date.now() - 60_000),
  sessionStartedAt: new Date(Date.now() - 25 * 60_000),
  sessionEventId: null,
  subject: 'Mathematics',
  ...overrides,
})

const response = () => {
  const result = { statusCode: undefined, body: undefined }
  result.status = jest.fn(function setStatus(code) {
    this.statusCode = code
    return this
  })
  result.json = jest.fn(function setBody(body) {
    this.body = body
    return this
  })
  return result
}

const invokeTimerRestore = async () => {
  const result = response()
  await getTimerState(
    { user: { userId }, query: { groupId: timerGroupId } },
    result,
  )
  return result
}

const recoveredTimer = (overrides = {}) => ({
  mode: 'FOCUS',
  focusElapsedSeconds: 1200,
  sessionStartedAt: new Date('2025-01-01T10:00:00.000Z'),
  sessionEventId: 'away-stable-event',
  sessionTargetMinutes: 25,
  ...overrides,
})

const invokeRecordSession = async (payload) => {
  const result = response()
  await recordSession({ user: { userId }, body: payload }, result)
  return { data: result.body, status: result.statusCode }
}

describe('completed-while-away recovery idempotency', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    sessions = new Map()
    timerState = null
    successfulWrites = 0

    timerFindOne.mockImplementation(async () => copyTimerState(timerState))
    timerFindOneAndUpdate.mockImplementation(async (filter, update) => {
      if (update.$set?.sessionEventId) {
        const sameSession =
          timerState &&
          String(timerState._id) === String(filter._id) &&
          timerState.mode === filter.mode &&
          timerState.isRunning === filter.isRunning &&
          timerState.sessionEventId == null &&
          new Date(timerState.sessionStartedAt || 0).getTime() ===
            new Date(filter.sessionStartedAt || 0).getTime()
        if (!sameSession) return null
        Object.assign(timerState, update.$set)
        return copyTimerState(timerState)
      }

      Object.assign(timerState || {}, update)
      return copyTimerState(timerState)
    })
    sessionFindOne.mockImplementation(async ({ user, eventId }) =>
      sessions.get(`${user}:${eventId}`) || null,
    )
    sessionCreate.mockImplementation(async (session) => {
      const key = `${session.user}:${session.eventId}`
      if (sessions.has(key)) {
        throw Object.assign(new Error('duplicate event ID'), { code: 11000 })
      }
      const saved = { ...session, _id: new mongoose.Types.ObjectId() }
      sessions.set(key, saved)
      successfulWrites += 1
      return saved
    })
    groupFindById.mockResolvedValue({ _id: groupId, subjects: ['Mathematics'] })
    membershipFindOne.mockResolvedValue({ status: 'active' })
    createActivity.mockResolvedValue(undefined)
  })

  it('persists one recovery event ID and reuses it across concurrent restores and retries', async () => {
    timerState = makeTimerState()

    const [first, concurrent] = await Promise.all([
      invokeTimerRestore(),
      invokeTimerRestore(),
    ])
    const firstEventId = first.body.data.sessionEventId

    expect(first.statusCode).toBe(200)
    expect(concurrent.statusCode).toBe(200)
    expect(first.body.data.completedWhileAway).toBe(true)
    expect(firstEventId).toMatch(/^away-/)
    expect(concurrent.body.data.sessionEventId).toBe(firstEventId)
    expect(timerState.sessionEventId).toBe(firstEventId)

    const retry = await invokeTimerRestore()
    expect(retry.body.data.sessionEventId).toBe(firstEventId)
  })

  it('reuses the event ID after a failed record and clears only after success', async () => {
    const state = recoveredTimer()
    const clearTimerState = jest.fn().mockResolvedValue({ data: { success: true } })
    const record = jest.fn()
      .mockRejectedValueOnce(new Error('temporary request failure'))
      .mockResolvedValueOnce({ data: { success: true } })
    const options = {
      timerState: state,
      timerGroupId,
      sessionGroupId: groupId,
      subject: 'Mathematics',
      recordSession: record,
      clearTimerState,
    }

    await expect(recoverCompletedFocusSession(options)).rejects.toThrow(
      'temporary request failure',
    )
    expect(clearTimerState).not.toHaveBeenCalled()

    await recoverCompletedFocusSession(options)

    expect(record.mock.calls.map(([payload]) => payload.eventId)).toEqual([
      state.sessionEventId,
      state.sessionEventId,
    ])
    expect(record.mock.calls[0][0]).toMatchObject({
      groupId,
      subject: 'Mathematics',
      status: 'COMPLETED',
    })
    expect(clearTimerState).toHaveBeenCalledTimes(1)
    expect(clearTimerState).toHaveBeenCalledWith(timerGroupId)
  })

  it('keeps personal recovery sessions ungrouped', async () => {
    const record = jest.fn().mockResolvedValue({ data: { success: true } })

    await recoverCompletedFocusSession({
      timerState: recoveredTimer(),
      timerGroupId: 'campus_lounge',
      sessionGroupId: null,
      subject: null,
      recordSession: record,
      clearTimerState: jest.fn().mockResolvedValue({ data: { success: true } }),
    })

    expect(record.mock.calls[0][0].groupId).toBeNull()
  })

  it('treats a concurrent duplicate-key response as success without duplicating sessions', async () => {
    timerState = makeTimerState({ sessionEventId: 'away-concurrent-event' })
    let releaseInitialLookups
    const initialLookups = new Promise((resolve) => {
      releaseInitialLookups = resolve
    })
    let initialLookupCount = 0
    const recordStatuses = []
    sessionFindOne.mockImplementation(async ({ user, eventId }) => {
      if (initialLookupCount < 2) {
        initialLookupCount += 1
        if (initialLookupCount === 2) releaseInitialLookups()
        await initialLookups
      }
      return sessions.get(`${user}:${eventId}`) || null
    })

    const clearTimerState = jest.fn().mockResolvedValue({ data: { success: true } })
    const record = async (payload) => {
      const result = await invokeRecordSession(payload)
      recordStatuses.push(result.status)
      return { data: result.data }
    }
    const options = {
      timerState: {
        ...recoveredTimer(),
        sessionEventId: timerState.sessionEventId,
      },
      timerGroupId,
      sessionGroupId: groupId,
      subject: 'Mathematics',
      recordSession: record,
      clearTimerState,
    }

    await Promise.all([
      recoverCompletedFocusSession(options),
      recoverCompletedFocusSession(options),
    ])

    expect(recordStatuses).toContain(200)
    expect(sessionCreate).toHaveBeenCalledTimes(2)
    expect(successfulWrites).toBe(1)
    expect(sessions.size).toBe(1)
    expect([...sessions.values()][0]).toMatchObject({
      user: userId,
      eventId: 'away-concurrent-event',
      groupId,
      subject: 'Mathematics',
      duration: 1200,
      status: 'COMPLETED',
      sessionType: 'FOCUS',
    })
    expect(clearTimerState).toHaveBeenCalledTimes(2)
  })

  it('does not clear timer state when the backend does not confirm recording', async () => {
    const clearTimerState = jest.fn().mockResolvedValue(undefined)

    await expect(recoverCompletedFocusSession({
      timerState: recoveredTimer(),
      timerGroupId,
      sessionGroupId: groupId,
      subject: 'Mathematics',
      recordSession: jest.fn().mockResolvedValue({ data: { success: false } }),
      clearTimerState,
    })).rejects.toThrow('Completed focus session recovery was not confirmed')

    expect(clearTimerState).not.toHaveBeenCalled()
  })

  it('creates a fresh event ID after reset and does not carry forward elapsed time', () => {
    const firstStartedAt = new Date('2025-01-01T10:00:00.000Z')
    const nextStartedAt = new Date('2025-01-01T11:00:00.000Z')
    const createEventId = jest.fn()
      .mockReturnValueOnce('first-session')
      .mockReturnValueOnce('next-session')
    const first = startFocusSessionTracking(
      { ...resetFocusSessionTracking() },
      createEventId,
      firstStartedAt,
    )
    const progressed = { ...first, focusElapsedSeconds: 900 }

    const reset = resetFocusSessionTracking(progressed)
    const next = startFocusSessionTracking(reset, createEventId, nextStartedAt)

    expect(reset).toEqual({
      sessionStartedAt: null,
      sessionEventId: null,
      focusElapsedSeconds: 0,
    })
    expect(next.sessionEventId).toBe('next-session')
    expect(next.sessionStartedAt).toBe(nextStartedAt)
    expect(next.focusElapsedSeconds).toBe(0)
    expect(progressed.focusElapsedSeconds).toBe(900)
    expect(createEventId).toHaveBeenCalledTimes(2)
  })

  it('retains the same event ID and timing across pause and resume', () => {
    const startedAt = new Date('2025-01-01T10:00:00.000Z')
    const createEventId = jest.fn(() => 'paused-session')
    const started = startFocusSessionTracking(
      { ...resetFocusSessionTracking() },
      createEventId,
      startedAt,
    )
    const paused = { ...started, focusElapsedSeconds: 420 }
    const resumed = startFocusSessionTracking(
      paused,
      createEventId,
      new Date('2025-01-01T10:10:00.000Z'),
    )

    expect(resumed.sessionEventId).toBe('paused-session')
    expect(resumed.sessionStartedAt).toBe(startedAt)
    expect(resumed.focusElapsedSeconds).toBe(420)
    expect(createEventId).toHaveBeenCalledTimes(1)
  })

  it('retains the persisted event ID when restoring and restarting a page session', () => {
    const createEventId = jest.fn(() => 'unexpected-new-id')
    const restored = restoreFocusSessionTracking({
      sessionStartedAt: '2025-01-01T10:00:00.000Z',
      sessionEventId: 'persisted-session',
      focusElapsedSeconds: 300,
    }, createEventId)
    const resumed = startFocusSessionTracking(restored, createEventId)

    expect(resumed.sessionEventId).toBe('persisted-session')
    expect(resumed.sessionStartedAt).toEqual(new Date('2025-01-01T10:00:00.000Z'))
    expect(resumed.focusElapsedSeconds).toBe(300)
    expect(createEventId).not.toHaveBeenCalled()
  })

  it('keeps recovery on the persisted event ID and preserves the FOCUS payload', async () => {
    const record = jest.fn().mockResolvedValue({ data: { success: true } })
    const clearTimerState = jest.fn().mockResolvedValue({ data: { success: true } })

    await recoverCompletedFocusSession({
      timerState: recoveredTimer({ sessionEventId: 'persisted-recovery-id' }),
      timerGroupId,
      sessionGroupId: groupId,
      subject: 'Mathematics',
      recordSession: record,
      clearTimerState,
    })

    expect(record.mock.calls[0][0]).toMatchObject({
      eventId: 'persisted-recovery-id',
      groupId,
      subject: 'Mathematics',
      duration: 1200,
      status: 'COMPLETED',
      sessionType: 'FOCUS',
    })
    expect(clearTimerState).toHaveBeenCalledWith(timerGroupId)
  })

  it('clears session identity and progress when tracking is reset', () => {
    const tracking = resetFocusSessionTracking({
      sessionStartedAt: new Date('2025-01-01T10:00:00.000Z'),
      sessionEventId: 'old-session',
      focusElapsedSeconds: 900,
    })

    expect(tracking).toEqual({
      sessionStartedAt: null,
      sessionEventId: null,
      focusElapsedSeconds: 0,
    })
  })

  it('orders a reset clear before an immediately restarted timer save', async () => {
    const queueTimerStateOperation = createFocusTimerStateQueue()
    const operations = []
    let finishClear
    const clear = queueTimerStateOperation(() => {
      operations.push('clear-started')
      return new Promise((resolve) => {
        finishClear = resolve
      })
    })
    const save = queueTimerStateOperation(async () => {
      operations.push('new-session-saved')
    })

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(operations).toEqual(['clear-started'])

    finishClear()
    await Promise.all([clear, save])
    expect(operations).toEqual(['clear-started', 'new-session-saved'])
  })
})
