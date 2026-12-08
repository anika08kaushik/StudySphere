export const resolveFocusSubject = (subject, groupSubjects = []) => {
  if (typeof subject !== 'string' || !Array.isArray(groupSubjects)) return null

  const requestedSubject = subject.trim().toLowerCase()
  if (!requestedSubject) return null

  const matchingSubject = groupSubjects.find(
    (groupSubject) =>
      typeof groupSubject === 'string' &&
      groupSubject.trim().toLowerCase() === requestedSubject,
  )

  return matchingSubject ? matchingSubject.trim() : null
}

export const buildFocusSessionPayload = ({
  eventId,
  groupId,
  subject = null,
  startTime,
  endTime,
  duration,
  status,
  targetMinutes = 25,
}) => ({
  eventId,
  groupId,
  subject: subject ?? null,
  startTime,
  endTime,
  duration,
  status,
  sessionType: 'FOCUS',
  targetMinutes,
})

const normalizeSessionEventId = (eventId) =>
  typeof eventId === 'string' && eventId.trim() ? eventId.trim() : null

export const startFocusSessionTracking = (
  tracking,
  createEventId,
  startedAt = new Date(),
) => ({
  ...tracking,
  sessionStartedAt: tracking?.sessionStartedAt || startedAt,
  sessionEventId: normalizeSessionEventId(tracking?.sessionEventId) || createEventId(),
})

export const restoreFocusSessionTracking = (timerState, createEventId) => ({
  sessionStartedAt: timerState?.sessionStartedAt
    ? new Date(timerState.sessionStartedAt)
    : null,
  sessionEventId:
    normalizeSessionEventId(timerState?.sessionEventId) || createEventId(),
  focusElapsedSeconds: timerState?.focusElapsedSeconds || 0,
})

export const resetFocusSessionTracking = (tracking = {}) => ({
  ...tracking,
  sessionStartedAt: null,
  sessionEventId: null,
  focusElapsedSeconds: 0,
})

export const createFocusTimerStateQueue = () => {
  let pending = Promise.resolve()

  return (operation) => {
    const next = pending.catch(() => {}).then(operation)
    pending = next.catch(() => {})
    return next
  }
}

export const recoverCompletedFocusSession = async ({
  timerState,
  timerGroupId,
  sessionGroupId,
  subject,
  recordSession,
  clearTimerState,
}) => {
  if (timerState?.mode === 'FOCUS' && (timerState.focusElapsedSeconds || 0) > 0) {
    const eventId = timerState.sessionEventId
    if (typeof eventId !== 'string' || !eventId.trim()) {
      throw new Error('Completed timer state is missing its session event ID')
    }

    const result = await recordSession(buildFocusSessionPayload({
      eventId,
      groupId: sessionGroupId,
      subject,
      startTime: timerState.sessionStartedAt ||
        new Date(Date.now() - timerState.focusElapsedSeconds * 1000),
      endTime: new Date(),
      duration: timerState.focusElapsedSeconds,
      status: 'COMPLETED',
      targetMinutes: timerState.sessionTargetMinutes || 25,
    }))
    if (result?.data?.success !== true) {
      throw new Error('Completed focus session recovery was not confirmed')
    }
  }

  await clearTimerState(timerGroupId)
}
