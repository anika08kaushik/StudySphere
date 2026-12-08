import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import mongoose from 'mongoose'
import {
  buildFocusSessionPayload,
  resolveFocusSubject,
} from '../../frontend/src/services/focusSessionPayload.js'

const timerFindOneAndUpdate = jest.fn()
const timerFindOne = jest.fn()
const sessionFindOne = jest.fn()
const sessionCreate = jest.fn()
const groupFindById = jest.fn()
const membershipFindOne = jest.fn()
const createActivity = jest.fn()

jest.unstable_mockModule('../src/models/FocusTimerState.js', () => ({
  default: {
    findOneAndUpdate: timerFindOneAndUpdate,
    findOne: timerFindOne,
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

const { getTimerState, recordSession, saveTimerState } =
  await import('../src/controllers/focusController.js')

const userId = new mongoose.Types.ObjectId().toString()
const groupId = new mongoose.Types.ObjectId().toString()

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

describe('Focus session subject tracking', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    sessionFindOne.mockResolvedValue(null)
    sessionCreate.mockImplementation(async (session) => session)
    groupFindById.mockResolvedValue({ _id: groupId, subjects: ['Mathematics'] })
    membershipFindOne.mockResolvedValue({ status: 'active' })
    createActivity.mockResolvedValue(undefined)
    timerFindOneAndUpdate.mockResolvedValue({ subject: 'Mathematics' })
  })

  it('only resolves a selected subject from the actual group subjects', () => {
    expect(resolveFocusSubject(' mathematics ', ['Mathematics'])).toBe('Mathematics')
    expect(resolveFocusSubject('Physics', ['Mathematics'])).toBeNull()
    expect(resolveFocusSubject('Mathematics', [])).toBeNull()
  })

  it.each([
    ['normal completion', 'COMPLETED', 'normal-event'],
    ['interrupted recording', 'INTERRUPTED', 'interrupted-event'],
    ['completed while away', 'COMPLETED', 'away-event'],
  ])('sends the selected subject for %s without changing its event ID or status', async (_, status, eventId) => {
    const payload = buildFocusSessionPayload({
      eventId,
      groupId,
      subject: 'Mathematics',
      startTime: new Date('2025-01-01T10:00:00.000Z'),
      endTime: new Date('2025-01-01T10:25:00.000Z'),
      duration: 1500,
      status,
      targetMinutes: 25,
    })
    const result = response()

    await recordSession({ user: { userId }, body: payload }, result)

    expect(result.statusCode).toBe(201)
    expect(sessionCreate).toHaveBeenCalledWith(expect.objectContaining({
      eventId,
      groupId,
      subject: 'Mathematics',
      duration: 1500,
      status,
    }))
  })

  it('saves and restores the selected subject in timer state', async () => {
    const saveResponse = response()
    await saveTimerState({
      user: { userId },
      body: {
        groupId,
        subject: 'Mathematics',
        sessionEventId: 'timer-session-event',
      },
    }, saveResponse)

    expect(saveResponse.statusCode).toBe(200)
    expect(timerFindOneAndUpdate.mock.calls[0][1].subject).toBe('Mathematics')
    expect(timerFindOneAndUpdate.mock.calls[0][1].sessionEventId).toBe('timer-session-event')

    timerFindOne.mockResolvedValue({
      isRunning: false,
      lastRunningUpdatedAt: null,
      toObject: () => ({ groupId, subject: 'Mathematics' }),
    })
    const restoreResponse = response()
    await getTimerState({ user: { userId }, query: { groupId } }, restoreResponse)

    expect(restoreResponse.statusCode).toBe(200)
    expect(restoreResponse.body.data.subject).toBe('Mathematics')
  })

  it('keeps legacy timer states without a subject valid and unassigned', async () => {
    timerFindOne.mockResolvedValue({
      isRunning: false,
      lastRunningUpdatedAt: null,
      toObject: () => ({ groupId }),
    })
    const result = response()

    await getTimerState({ user: { userId }, query: { groupId } }, result)

    expect(result.statusCode).toBe(200)
    expect(resolveFocusSubject(result.body.data.subject, ['Mathematics'])).toBeNull()
  })
})
