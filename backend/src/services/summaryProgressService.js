const PROGRESS_TTL_MS = 15 * 60 * 1000

const progressByRequest = new Map()

const buildKey = (userId, fileId) => `${String(userId)}:${String(fileId)}`

const pruneExpired = (now = Date.now()) => {
  for (const [key, entry] of progressByRequest.entries()) {
    if (now - entry.updatedAt > PROGRESS_TTL_MS) {
      progressByRequest.delete(key)
    }
  }
}

/**
 * Lightweight in-process progress registry for long-running summarization requests.
 * Keyed by user + file so one user never sees another user's progress.
 */
export const setSummaryProgress = (userId, fileId, event = {}) => {
  if (!userId || !fileId) return null
  pruneExpired()
  const key = buildKey(userId, fileId)
  const now = Date.now()
  const previous = progressByRequest.get(key)

  const next = {
    stage: event.stage || 'working',
    message: event.message || '',
    currentSection: event.currentSection ?? null,
    totalSections: event.totalSections ?? null,
    cachedSections: event.cachedSections ?? null,
    cached: Boolean(event.cached),
    startedAt: previous?.startedAt || event.startedAt || now,
    updatedAt: now,
  }

  progressByRequest.set(key, next)
  return next
}

export const getSummaryProgress = (userId, fileId) => {
  if (!userId || !fileId) return null
  pruneExpired()
  return progressByRequest.get(buildKey(userId, fileId)) || null
}

export const clearSummaryProgress = (userId, fileId) => {
  if (!userId || !fileId) return
  progressByRequest.delete(buildKey(userId, fileId))
}

export const resetSummaryProgressForTests = () => {
  progressByRequest.clear()
}

export default {
  setSummaryProgress,
  getSummaryProgress,
  clearSummaryProgress,
}
