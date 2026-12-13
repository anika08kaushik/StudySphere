import FileChunkSummary from '../models/FileChunkSummary.js'

const logCacheIssue = (message, reason) => {
  console.warn(`[ai-summary] ${message} reason=${reason || 'cache-error'}`)
}

/**
 * Creates a per-file/version chunk-summary cache.
 *
 * The caller must only construct this after the request has been authorized. Cache
 * entries are keyed by a hash that includes the file id, document version, chunk
 * content hash, provider, model, and prompt/schema version, so stale or incompatible
 * summaries are never reused.
 */
export const createChunkSummaryCache = ({ fileId, groupId, documentVersion }) => ({
  async get(cacheKey) {
    try {
      const record = await FileChunkSummary.findOne({ cacheKey }).lean()
      if (!record) return null
      return {
        summary: record.summary,
        chunkIndex: record.chunkIndex,
        cachedAt: record.updatedAt,
      }
    } catch (error) {
      logCacheIssue('chunk cache read failed', error?.message)
      return null
    }
  },

  async set(cacheKey, payload) {
    try {
      await FileChunkSummary.updateOne(
        { cacheKey },
        {
          $set: {
            fileId,
            groupId,
            documentVersion,
            chunkIndex: payload.chunkIndex,
            chunkHash: payload.chunkHash,
            provider: payload.provider,
            model: payload.model,
            schemaVersion: payload.schemaVersion,
            sourceChars: payload.sourceChars,
            summary: payload.summary,
          },
        },
        { upsert: true },
      )
    } catch (error) {
      logCacheIssue('chunk cache write failed', error?.message)
    }
  },
})

export default createChunkSummaryCache
