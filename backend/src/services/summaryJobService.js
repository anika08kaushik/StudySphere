const TERMINAL_TTL_MS = 15 * 60 * 1000
const STALE_GRACE_MS = 60 * 1000
const DEFAULT_JOB_TIMEOUT_MS = 60 * 60 * 1000

const jobsByKey = new Map()

// Extracted document text kept briefly so a retried AI-summary job never has
// to re-extract (or regenerate the fast summary). In-process only: after a
// restart the controller falls back to re-extracting, which is still cheap.
const SOURCE_TEXT_TTL_MS = 2 * 60 * 60 * 1000
const sourceTextByKey = new Map()

const buildKey = (fileId, documentVersion) =>
  `${String(fileId)}:${Number(documentVersion) || 1}`

const pruneSourceText = (now = Date.now()) => {
  for (const [key, entry] of sourceTextByKey.entries()) {
    if (now - entry.storedAt > SOURCE_TEXT_TTL_MS) {
      sourceTextByKey.delete(key)
    }
  }
}

export const setJobSourceText = (fileId, documentVersion, text) => {
  if (!fileId || typeof text !== 'string' || !text) return
  pruneSourceText()
  sourceTextByKey.set(buildKey(fileId, documentVersion), {
    text,
    storedAt: Date.now(),
  })
}

export const getJobSourceText = (fileId, documentVersion) => {
  const entry = sourceTextByKey.get(buildKey(fileId, documentVersion))
  if (!entry) return null
  if (Date.now() - entry.storedAt > SOURCE_TEXT_TTL_MS) {
    sourceTextByKey.delete(buildKey(fileId, documentVersion))
    return null
  }
  return entry.text
}

export const clearJobSourceText = (fileId, documentVersion) => {
  sourceTextByKey.delete(buildKey(fileId, documentVersion))
}

const readPositiveInt = (value, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

const resolveJobTimeoutMs = (override) =>
  readPositiveInt(override ?? process.env.AI_SUMMARY_JOB_TIMEOUT_MS, DEFAULT_JOB_TIMEOUT_MS)

const pruneExpired = (now = Date.now()) => {
  for (const [key, job] of jobsByKey.entries()) {
    if (job.status !== 'running' && now - job.updatedAt > TERMINAL_TTL_MS) {
      jobsByKey.delete(key)
    }
  }
}

const normalizeProgressEvent = (event = {}, startedAt) => ({
  stage: event.stage || 'working',
  message: event.message || '',
  currentSection: event.currentSection ?? null,
  totalSections: event.totalSections ?? null,
  cachedSections: event.cachedSections ?? null,
  cached: Boolean(event.cached),
  startedAt,
  updatedAt: Date.now(),
})

const isStaleRunning = (job, now = Date.now()) =>
  job?.status === 'running' && now > job.deadline + STALE_GRACE_MS

/**
 * In-process registry of summarization jobs keyed by file + document version.
 * A second POST for the same key while a job is running is rejected so duplicate
 * requests never launch duplicate provider calls. Terminal states are retained
 * briefly so GET status can report completed/failed after the fact.
 */
export const acquireSummaryJob = (fileId, documentVersion, { jobTimeoutMs } = {}) => {
  if (!fileId) return { acquired: false, job: null }
  pruneExpired()
  const key = buildKey(fileId, documentVersion)
  const now = Date.now()
  const existing = jobsByKey.get(key)

  if (existing?.status === 'running' && !isStaleRunning(existing, now)) {
    return { acquired: false, job: existing }
  }

  const job = {
    status: 'running',
    startedAt: now,
    updatedAt: now,
    deadline: now + resolveJobTimeoutMs(jobTimeoutMs),
    progress: existing?.progress || null,
    error: null,
  }
  jobsByKey.set(key, job)
  return { acquired: true, job }
}

export const updateSummaryJobProgress = (fileId, documentVersion, event = {}) => {
  const job = jobsByKey.get(buildKey(fileId, documentVersion))
  if (!job || job.status !== 'running') return null
  job.progress = normalizeProgressEvent(event, job.startedAt)
  job.updatedAt = Date.now()
  return job
}

export const finishSummaryJob = (fileId, documentVersion, { status, error = null } = {}) => {
  const job = jobsByKey.get(buildKey(fileId, documentVersion))
  if (!job) return null
  job.status = status === 'failed' ? 'failed' : 'completed'
  job.error = error ? String(error?.message || error) : null
  job.updatedAt = Date.now()
  if (job.progress) {
    job.progress.stage = job.status === 'completed' ? 'done' : 'error'
    job.progress.message = job.error || job.progress.message
    job.progress.updatedAt = job.updatedAt
  }
  return job
}

export const getSummaryJob = (fileId, documentVersion) => {
  pruneExpired()
  const job = jobsByKey.get(buildKey(fileId, documentVersion)) || null
  if (isStaleRunning(job)) {
    job.status = 'failed'
    job.error = 'Summary generation timed out or was interrupted. Please try again.'
    job.updatedAt = Date.now()
  }
  return job
}

export const resetSummaryJobsForTests = () => {
  jobsByKey.clear()
  sourceTextByKey.clear()
}

export default {
  acquireSummaryJob,
  updateSummaryJobProgress,
  finishSummaryJob,
  getSummaryJob,
  setJobSourceText,
  getJobSourceText,
  clearJobSourceText,
  resetSummaryJobsForTests,
}
