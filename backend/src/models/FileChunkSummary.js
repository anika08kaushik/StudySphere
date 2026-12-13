import mongoose from 'mongoose'

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

const fileChunkSummarySchema = new mongoose.Schema(
  {
    // Deterministic hash of file + version + chunk content + model + prompt schema.
    cacheKey: {
      type: String,
      required: true,
      unique: true,
    },

    fileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'File',
      required: true,
      index: true,
    },

    groupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'StudyGroup',
      required: true,
      index: true,
    },

    documentVersion: {
      type: Number,
      required: true,
    },

    chunkIndex: {
      type: Number,
      required: true,
    },

    chunkHash: {
      type: String,
      required: true,
    },

    provider: {
      type: String,
      required: true,
    },

    model: {
      type: String,
      required: true,
    },

    schemaVersion: {
      type: Number,
      required: true,
    },

    sourceChars: {
      type: Number,
      default: 0,
    },

    // Only successfully validated chunk summaries are ever written here.
    summary: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },

    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + THIRTY_DAYS_MS),
    },
  },
  {
    timestamps: true,
  },
)

fileChunkSummarySchema.index({ fileId: 1, documentVersion: 1 })
fileChunkSummarySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const FileChunkSummary =
  mongoose.models.FileChunkSummary ||
  mongoose.model('FileChunkSummary', fileChunkSummarySchema)

export default FileChunkSummary
