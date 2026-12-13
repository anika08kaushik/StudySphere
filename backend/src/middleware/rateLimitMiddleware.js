// Lightweight fixed-window rate limiter (in-memory, per process).
//
// StudySphere runs as a single backend instance (same constraint as the
// summary job registry), so an in-process Map is sufficient. Limits are
// keyed by authenticated userId when available, falling back to client IP —
// auth endpoints run pre-auth so they key on IP (plus email where supplied).

const buckets = new Map()
const SWEEP_INTERVAL_MS = 60 * 1000

let lastSweep = Date.now()
const sweep = (now = Date.now()) => {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return
  lastSweep = now
  for (const [key, bucket] of buckets.entries()) {
    if (now - bucket.resetAt > 0) buckets.delete(key)
  }
}

export const resetRateLimitsForTests = () => {
  buckets.clear()
  lastSweep = Date.now()
}

/**
 * @param {object} options
 * @param {number} options.windowMs  window length in milliseconds
 * @param {number} options.max       max requests per window per key
 * @param {(req) => string} [options.keyFn]  custom key extractor
 * @param {string} [options.message] 429 message
 */
export const createRateLimiter = ({ windowMs, max, keyFn, message }) => {
  return (request, response, next) => {
    sweep()
    const key = keyFn ? keyFn(request) : (request.user?.userId || request.ip || 'unknown')
    const now = Date.now()
    let bucket = buckets.get(key)
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs }
      buckets.set(key, bucket)
    }
    bucket.count += 1
    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
      response.set('Retry-After', String(retryAfterSec))
      return response.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: message || 'Too many requests. Please try again later.',
      })
    }
    next()
  }
}

// Auth endpoints: pre-auth, so keyed by IP. Generous enough for a shared
// campus NAT while still stopping credential-stuffing and OTP spam.
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 50,
  keyFn: (req) => `auth:${req.ip || 'unknown'}`,
  message: 'Too many authentication attempts. Please wait before trying again.',
})

// File upload: authenticated, per-user. 60 uploads/hour is far above normal use.
export const uploadRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyFn: (req) => `upload:${req.user?.userId || req.ip || 'unknown'}`,
  message: 'Upload limit reached. Please try again later.',
})

// AI summarization: expensive background work, per-user.
export const summarizeRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyFn: (req) => `summarize:${req.user?.userId || req.ip || 'unknown'}`,
  message: 'Summary generation limit reached. Please try again later.',
})

export default { createRateLimiter, authRateLimiter, uploadRateLimiter, summarizeRateLimiter, resetRateLimitsForTests }
