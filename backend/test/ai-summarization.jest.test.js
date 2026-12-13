import { afterEach, describe, expect, it, jest } from '@jest/globals'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import AuditLog from '../src/models/AuditLog.js'
import File from '../src/models/file.js'
import Membership from '../src/models/Membership.js'
import authenticate from '../src/middleware/authMiddleware.js'
import authorizeGroup from '../src/middleware/authzMiddleware.js'
import {
  summarizeFile,
  getSummarizeProgress,
  getSummaryStatus,
} from '../src/controllers/fileController.js'
import FileChunkSummary from '../src/models/FileChunkSummary.js'
import fileRoutes from '../src/routes/fileRoutes.js'
import storageService from '../src/services/storageService.js'
import { createChunkSummaryCache } from '../src/services/summaryChunkCacheService.js'
import {
  resetSummaryProgressForTests,
  setSummaryProgress,
} from '../src/services/summaryProgressService.js'
import { resetSummaryJobsForTests } from '../src/services/summaryJobService.js'
import {
  extractTextFromBuffer,
  MAX_SUMMARIZABLE_FILE_SIZE,
  normalizeExtractedText,
} from '../src/services/documentExtractionService.js'
import {
  AISummaryError,
  buildChunkCacheKey,
  generateAiProseSummary,
  resolveAIConfig,
  splitTextIntoChunks,
  summarizeDocumentText,
} from '../src/services/aiSummaryService.js'
import { resetAiQueueForTests } from '../src/services/aiQueueService.js'
import { buildExtractiveSummary } from '../src/services/extractiveSummaryService.js'

const buildMinimalPdf = (text = '') => {
  const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const contentStream = text
    ? `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
    : 'q Q'

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ]

  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += obj
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(pdf, 'utf8')
}

const VALID_SUMMARY_PAYLOAD = {
  overview: {
    summary: 'This study note introduces convolutional neural networks for image classification.',
    objective: 'Explain convolution, pooling, and backpropagation in visual recognition.',
    coreConcepts: ['Convolution', 'Pooling', 'ReLU Activation'],
  },
  keyPoints: [
    'Convolutional filters detect local spatial features such as edges and textures.',
    'Pooling layers reduce spatial dimensions and computational overhead.',
  ],
  importantTerms: [
    { term: 'Kernel', definition: 'A small learnable weight matrix slid across an input tensor.' },
  ],
  conclusion: {
    takeaway: 'CNNs learn hierarchical visual representations efficiently via weight sharing.',
    significance: 'Weight sharing makes deep image models practical at scale.',
  },
}

const AI_SUMMARY_TEXT =
  'This document explains how the operating system manages processes, memory, files, and hardware through well-defined abstractions and policies.'

// Stage-B prose prompts are identifiable by their distinctive instructions;
// they must not collide with the chunked summarizeDocumentText prompts.
const isAiSummaryPrompt = (prompt) =>
  prompt.includes('Summarize part ') ||
  prompt.includes('Part summaries:') ||
  prompt.includes('Write a study summary of the document')

const mockProviderFetch = (overrides = {}) =>
  jest.fn(async (_url, init) => {
    const prompt = JSON.parse(init.body).messages[1].content
    if (isAiSummaryPrompt(prompt)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: {
            role: 'assistant',
            content: JSON.stringify({ summary: overrides.aiSummaryText ?? AI_SUMMARY_TEXT }),
          },
        }),
      }
    }
    const payload = overrides.chunkPayload ?? {
      sectionSummary: 'Chunk summary of study material.',
      keyPoints: ['Chunk point 1'],
      importantTerms: [{ term: 'Term', definition: 'Definition from chunk' }],
    }
    const isSynthesis = prompt.includes('combined section summaries')
    return {
      ok: true,
      status: 200,
      json: async () => ({
        message: {
          role: 'assistant',
          content: JSON.stringify(isSynthesis ? VALID_SUMMARY_PAYLOAD : payload),
        },
      }),
    }
  })

const waitForJobStatus = async ({ token, fileId, groupId, want, timeoutMs = 8000 }) => {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const res = await invokeStatusPipeline({ token, fileId, groupId })
    last = res.body?.data || null
    if (last?.status === want) return last
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return last
}

const createMockResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code
    return this
  },
  json(payload) {
    this.body = payload
    return this
  },
})

const invokeSummarizePipeline = async ({ token, fileId, groupId, body = {} }) => {
  const req = {
    params: { id: fileId },
    query: { groupId },
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }
  const res = createMockResponse()

  let authed = false
  await authenticate(req, res, () => {
    authed = true
  })
  if (!authed) return res

  let authorized = false
  await authorizeGroup(req, res, () => {
    authorized = true
  })
  if (!authorized) return res

  await summarizeFile(req, res)
  return res
}

const invokeProgressPipeline = async ({ token, fileId, groupId }) => {
  const req = {
    params: { id: fileId },
    query: { groupId },
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }
  const res = createMockResponse()

  let authed = false
  await authenticate(req, res, () => {
    authed = true
  })
  if (!authed) return res

  let authorized = false
  await authorizeGroup(req, res, () => {
    authorized = true
  })
  if (!authorized) return res

  await getSummarizeProgress(req, res)
  return res
}

const invokeStatusPipeline = async ({ token, fileId, groupId }) => {
  const req = {
    params: { id: fileId },
    query: { groupId },
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }
  const res = createMockResponse()

  let authed = false
  await authenticate(req, res, () => {
    authed = true
  })
  if (!authed) return res

  let authorized = false
  await authorizeGroup(req, res, () => {
    authorized = true
  })
  if (!authorized) return res

  await getSummaryStatus(req, res)
  return res
}

describe('Phase 1 — Document extraction & AI summarization', () => {
  const originalFetch = globalThis.fetch
  const originalEnv = { ...process.env }

  afterEach(() => {
    jest.restoreAllMocks()
    resetSummaryProgressForTests()
    resetSummaryJobsForTests()
    resetAiQueueForTests()
    globalThis.fetch = originalFetch
    process.env = { ...originalEnv }
  })

  it('extracts and normalizes text from a real selectable PDF', async () => {
    const pdfBuffer = buildMinimalPdf('Convolutional neural networks use shared weights for spatial feature extraction.')
    const extracted = await extractTextFromBuffer(pdfBuffer, {
      name: 'cnn-notes.pdf',
      mimeType: 'application/pdf',
    })

    expect(extracted.format).toBe('pdf')
    expect(extracted.text).toContain('Convolutional neural networks use shared weights')
    expect(extracted.pageCount).toBe(1)
  })

  it('detects scanned/image-only PDFs without selectable text', async () => {
    const scannedPdfBuffer = buildMinimalPdf('')
    await expect(
      extractTextFromBuffer(scannedPdfBuffer, {
        name: 'scanned-lecture.pdf',
        mimeType: 'application/pdf',
      }),
    ).rejects.toMatchObject({
      name: 'DocumentExtractionError',
      statusCode: 422,
      code: 'SCANNED_PDF',
    })
  })

  it('handles corrupted PDF and DOCX buffers gracefully', async () => {
    await expect(
      extractTextFromBuffer(Buffer.from('not-a-valid-pdf'), {
        name: 'broken.pdf',
        mimeType: 'application/pdf',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'CORRUPTED_DOCUMENT',
    })

    await expect(
      extractTextFromBuffer(Buffer.from('not-a-valid-docx'), {
        name: 'broken.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'CORRUPTED_DOCUMENT',
    })
  })

  it('extracts text from DOCX, TXT, and Markdown and rejects empty or unsupported files', async () => {
    const docxResult = await extractTextFromBuffer(
      Buffer.from('fake-docx-bytes'),
      {
        name: 'study-guide.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      {
        extractDocx: async () => ({
          value: '  Operating Systems   \r\n\r\n\r\nProcess scheduling coordinates CPU allocation.  ',
        }),
      },
    )
    expect(docxResult.format).toBe('docx')
    expect(docxResult.text).toBe('Operating Systems\n\nProcess scheduling coordinates CPU allocation.')

    const markdownResult = await extractTextFromBuffer(
      Buffer.from('# Study Guide\n\nPhotosynthesis converts light into chemical energy.', 'utf8'),
      { name: 'study-guide.md', mimeType: 'text/markdown' },
    )
    expect(markdownResult.format).toBe('txt')
    expect(markdownResult.text).toContain('Photosynthesis converts light into chemical energy.')

    expect(normalizeExtractedText('Hello   world\r\n\r\n\r\nNext   line')).toBe('Hello world\n\nNext line')

    await expect(
      extractTextFromBuffer(Buffer.from('   \n\t  '), { name: 'blank.txt', mimeType: 'text/plain' }),
    ).rejects.toMatchObject({ statusCode: 422, code: 'EMPTY_DOCUMENT' })

    await expect(
      extractTextFromBuffer(Buffer.from('col1,col2\n1,2'), { name: 'data.csv', mimeType: 'text/plain' }),
    ).rejects.toMatchObject({ statusCode: 415, code: 'UNSUPPORTED_FORMAT' })

    const oversized = Buffer.alloc(MAX_SUMMARIZABLE_FILE_SIZE + 1)
    await expect(
      extractTextFromBuffer(oversized, { name: 'huge.txt', mimeType: 'text/plain' }),
    ).rejects.toMatchObject({ statusCode: 413, code: 'FILE_TOO_LARGE' })
  })

  it('splits large documents into chunks and synthesizes a structured summary', async () => {
    const longText = Array.from({ length: 8 }, (_, idx) => `Paragraph ${idx + 1}: ` + 'A'.repeat(180)).join('\n\n')
    const chunks = splitTextIntoChunks(longText, 500, 60)
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks.length).toBeLessThanOrEqual(14)

    const promptsSent = []
    const mockFetch = jest.fn(async (_url, init) => {
      const body = JSON.parse(init.body)
      const prompt = body.messages[1].content
      promptsSent.push(prompt)
      const isSynthesis = prompt.includes('combined section summaries')
      const payload = isSynthesis
        ? VALID_SUMMARY_PAYLOAD
        : {
            sectionSummary: 'Chunk summary of study material.',
            keyPoints: ['Chunk point 1'],
            importantTerms: [{ term: 'Term', definition: 'Definition from chunk' }],
          }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: { role: 'assistant', content: JSON.stringify(payload) },
        }),
      }
    })

    const result = await summarizeDocumentText(
      { text: longText, fileName: 'long-lecture.txt', format: 'txt' },
      {
        config: {
          provider: 'ollama',
          baseUrl: 'http://localhost:11434',
          model: 'qwen3:8b',
          keepAlive: '10m',
        },
        fetchImpl: mockFetch,
        chunkLimit: 500,
        chunkOverlap: 60,
      },
    )

    expect(mockFetch).toHaveBeenCalledTimes(chunks.length + 1)
    expect(result.meta.chunksProcessed).toBe(chunks.length)
    expect(result.overview.summary).toBe(VALID_SUMMARY_PAYLOAD.overview.summary)
    expect(result.keyPoints).toEqual(VALID_SUMMARY_PAYLOAD.keyPoints)
    expect(result.importantTerms).toEqual(VALID_SUMMARY_PAYLOAD.importantTerms)
    expect(result.conclusion.takeaway).toBe(VALID_SUMMARY_PAYLOAD.conclusion.takeaway)
  })

  it('defaults to Ollama and keeps Qwen thinking content out of the structured summary', async () => {
    expect(resolveAIConfig({})).toMatchObject({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'qwen3:4b',
      keepAlive: '10m',
    })

    const fetchSpy = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        message: {
          role: 'assistant',
          thinking: 'Private internal reasoning must not be shown.',
          content: `<think>Private internal reasoning must not be shown.</think>${JSON.stringify(VALID_SUMMARY_PAYLOAD)}`,
        },
      }),
    }))
    const summary = await summarizeDocumentText(
      { text: 'A short academic document about neural network optimization.' },
      {
        env: {
          OLLAMA_BASE_URL: 'http://127.0.0.1:11434/',
          OLLAMA_MODEL: 'qwen3:8b',
          OLLAMA_KEEP_ALIVE: '12m',
        },
        fetchImpl: fetchSpy,
        timeoutMs: 10000,
      },
    )

    expect(summary.meta).toMatchObject({ provider: 'ollama', model: 'qwen3:8b' })
    expect(summary.overview.summary).toBe(VALID_SUMMARY_PAYLOAD.overview.summary)
    expect(summary.keyPoints).toEqual(VALID_SUMMARY_PAYLOAD.keyPoints)
    expect(summary.importantTerms).toEqual(VALID_SUMMARY_PAYLOAD.importantTerms)
    expect(summary.conclusion).toEqual(VALID_SUMMARY_PAYLOAD.conclusion)
    expect(JSON.stringify(summary)).not.toContain('Private internal reasoning')

    const [url, options] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:11434/api/chat')
    expect(options.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(options.headers.Authorization).toBeUndefined()
    expect(JSON.parse(options.body)).toMatchObject({
      model: 'qwen3:8b',
      stream: false,
      format: {
        type: 'object',
        required: ['overview', 'keyPoints', 'importantTerms', 'conclusion'],
      },
      think: false,
      keep_alive: '12m',
      options: { temperature: 0.2, num_predict: 1200, num_ctx: 16384 },
      messages: [
        { role: 'system', content: expect.stringContaining('academic study assistant') },
        { role: 'user', content: expect.stringContaining('"importantTerms"') },
      ],
    })
  })

  it('reports Ollama unavailable, missing-model, and empty-response errors clearly', async () => {
    const config = resolveAIConfig({})
    const unavailable = await summarizeDocumentText(
      { text: 'A document long enough to test the local provider connection.' },
      {
        config,
        fetchImpl: async () => { throw new TypeError('fetch failed') },
      },
    ).then(() => null, (error) => error)
    expect(unavailable).toMatchObject({
      statusCode: 503,
      code: 'AI_PROVIDER_UNAVAILABLE',
    })
    expect(unavailable.message).toContain('Ollama is unavailable at http://localhost:11434')

    const missingModel = await summarizeDocumentText(
      { text: 'A document long enough to test a missing local model.' },
      {
        config,
        fetchImpl: async () => ({
          ok: false,
          status: 404,
          json: async () => ({ error: 'model "qwen3:4b" not found' }),
        }),
      },
    ).then(() => null, (error) => error)
    expect(missingModel).toMatchObject({
      statusCode: 503,
      code: 'AI_MODEL_NOT_FOUND',
    })
    expect(missingModel.message).toContain('ollama pull qwen3:4b')

    await expect(
      summarizeDocumentText(
        { text: 'A document long enough to test an empty local model response.' },
        {
          config,
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ message: { content: '', thinking: 'not a summary' } }),
          }),
        },
      ),
    ).rejects.toMatchObject({ statusCode: 502, code: 'AI_EMPTY_RESPONSE' })

    await expect(
      summarizeDocumentText(
        { text: 'A document long enough to test invalid local model output.' },
        {
          config,
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ message: { content: 'not valid json' } }),
          }),
        },
      ),
    ).rejects.toMatchObject({ statusCode: 502, code: 'AI_INVALID_RESPONSE' })

    const timeoutError = new Error('Request timed out')
    timeoutError.name = 'TimeoutError'
    await expect(
      summarizeDocumentText(
        { text: 'A document long enough to test local inference timeouts.' },
        { config, fetchImpl: async () => { throw timeoutError } },
      ),
    ).rejects.toMatchObject({ statusCode: 504, code: 'AI_TIMEOUT' })
  })

  it('handles AI provider timeouts, rate limits, invalid JSON, and missing keys', async () => {
    await expect(
      summarizeDocumentText(
        { text: 'Valid study notes content for testing.', fileName: 'notes.txt' },
        { env: { AI_PROVIDER: 'gemini' } },
      ),
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_NOT_CONFIGURED' })

    const timeoutError = new Error('Timed out')
    timeoutError.name = 'TimeoutError'
    await expect(
      summarizeDocumentText(
        { text: 'Valid study notes content for testing.', fileName: 'notes.txt' },
        {
          config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-2.5-flash' },
          fetchImpl: async () => { throw timeoutError },
        },
      ),
    ).rejects.toMatchObject({ statusCode: 504, code: 'AI_TIMEOUT' })

    await expect(
      summarizeDocumentText(
        { text: 'Valid study notes content for testing.', fileName: 'notes.txt' },
        {
          config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-2.5-flash' },
          fetchImpl: async () => ({ ok: false, status: 429 }),
        },
      ),
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_RATE_LIMITED' })

    await expect(
      summarizeDocumentText(
        { text: 'Valid study notes content for testing.', fileName: 'notes.txt' },
        {
          config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-2.5-flash' },
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [{ content: { parts: [{ text: 'not-valid-json' }] } }],
            }),
          }),
        },
      ),
    ).rejects.toBeInstanceOf(AISummaryError)
  })

  it('uses the supported Gemini endpoint, API-key header, and JSON response mode', async () => {
    const config = resolveAIConfig({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key' })
    expect(config).toMatchObject({
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
    })

    const fetchSpy = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_SUMMARY_PAYLOAD) }] } }],
      }),
    }))

    await summarizeDocumentText(
      { text: 'Short document to verify Gemini request configuration.' },
      {
        env: { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key' },
        fetchImpl: fetchSpy,
      },
    )

    const [url, options] = fetchSpy.mock.calls[0]
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    )
    expect(options.headers).toMatchObject({
      'Content-Type': 'application/json',
      'x-goog-api-key': 'test-key',
    })
    expect(JSON.parse(options.body)).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: expect.any(String) }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    })
  })

  it('reports Gemini model errors with provider detail while redacting the API key', async () => {
    const apiKey = 'do-not-echo-this-key'
    const error = await summarizeDocumentText(
      { text: 'Short document to test a missing Gemini model.' },
      {
        config: { provider: 'gemini', apiKey, model: 'missing-model' },
        fetchImpl: async () => ({
          ok: false,
          status: 404,
          json: async () => ({
            error: { message: `Model is unavailable. Key was ${apiKey}.` },
          }),
        }),
      },
    ).then(() => null, (caught) => caught)

    expect(error).toMatchObject({
      name: 'AISummaryError',
      statusCode: 502,
      code: 'AI_MODEL_NOT_FOUND',
    })
    expect(error.message).toContain('Model is unavailable.')
    expect(error.message).not.toContain(apiKey)
  })

  it('distinguishes provider availability failures from request/configuration errors', async () => {
    const error = await summarizeDocumentText(
      { text: 'Short document to test provider availability errors.' },
      {
        config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.5-flash-lite' },
        fetchImpl: async () => ({
          ok: false,
          status: 503,
          json: async () => ({
            error: { message: 'This model is temporarily experiencing high demand.' },
          }),
        }),
      },
    ).then(() => null, (caught) => caught)

    expect(error).toMatchObject({
      name: 'AISummaryError',
      statusCode: 503,
      code: 'AI_PROVIDER_UNAVAILABLE',
    })
    expect(error.message).toContain('temporarily experiencing high demand')
  })

  it('maps malformed provider response bodies to an explicit AI error', async () => {
    const error = await summarizeDocumentText(
      { text: 'Short document to test malformed provider responses.' },
      {
        config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.5-flash-lite' },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => { throw new SyntaxError('invalid JSON') },
        }),
      },
    ).then(() => null, (caught) => caught)

    expect(error).toMatchObject({
      name: 'AISummaryError',
      statusCode: 502,
      code: 'AI_INVALID_RESPONSE',
    })
  })

  it('enforces authorization, caches summaries per version, and invalidates on version bump', async () => {
    process.env.JWT_SECRET = 'phase1-jest-secret'
    process.env.AI_PROVIDER = 'ollama'
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434'
    process.env.OLLAMA_MODEL = 'qwen3:4b'

    const groupId = new mongoose.Types.ObjectId().toString()
    const ownerId = new mongoose.Types.ObjectId().toString()
    const blockedMemberId = new mongoose.Types.ObjectId().toString()
    const outsiderId = new mongoose.Types.ObjectId().toString()
    const fileId = new mongoose.Types.ObjectId().toString()

    const fileRecord = {
      _id: fileId,
      name: 'neural-nets.txt',
      originalName: 'neural-nets.txt',
      mimeType: 'text/plain',
      size: 120,
      storageKey: 'groups/g/files/neural-nets.txt',
      groupId,
      uploadedBy: ownerId,
      sharedWith: [ownerId],
      permissions: ['view', 'download'],
      version: 1,
      aiSummary: null,
      aiSummaryVersion: null,
      aiSummaryGeneratedAt: null,
      save: jest.fn(async function save() { return this }),
    }

    jest.spyOn(Membership, 'findOne').mockImplementation(async (query) => {
      if (String(query.userId) === outsiderId) return null
      return { status: 'active', role: 'student' }
    })
    jest.spyOn(File, 'findById').mockResolvedValue(fileRecord)
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})

    const getFileSpy = jest.spyOn(storageService, 'getFile').mockResolvedValue({
      Body: Buffer.from(
        'Neural networks optimize parameters using gradient descent and backpropagation across layers.',
        'utf8',
      ),
    })

    const fetchSpy = mockProviderFetch()
    globalThis.fetch = fetchSpy

    const summarizeRoute = fileRoutes.stack.find(
      (layer) => layer.route?.path === '/:id/summarize' && layer.route.methods?.post,
    )
    expect(summarizeRoute).toBeDefined()

    const ownerToken = jwt.sign({ userId: ownerId, email: 'owner@test.edu' }, process.env.JWT_SECRET)
    const blockedToken = jwt.sign({ userId: blockedMemberId, email: 'blocked@test.edu' }, process.env.JWT_SECRET)
    const outsiderToken = jwt.sign({ userId: outsiderId, email: 'outsider@test.edu' }, process.env.JWT_SECRET)

    const unauthRes = await invokeSummarizePipeline({ token: null, fileId, groupId })
    expect(unauthRes.statusCode).toBe(401)

    const outsiderRes = await invokeSummarizePipeline({ token: outsiderToken, fileId, groupId })
    expect(outsiderRes.statusCode).toBe(403)

    const unsharedRes = await invokeSummarizePipeline({ token: blockedToken, fileId, groupId })
    expect(unsharedRes.statusCode).toBe(403)

    const firstRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(firstRes.statusCode).toBe(200)
    expect(firstRes.body.success).toBe(true)
    expect(firstRes.body.data.cached).toBe(false)
    // Stage A: the fast extractive summary is returned immediately.
    expect(firstRes.body.data.meta.stage).toBe('extractive')
    expect(firstRes.body.data.overview.summary).toBeTruthy()
    expect(firstRes.body.data.keyPoints.length).toBeGreaterThan(0)
    expect(getFileSpy).toHaveBeenCalledTimes(1)

    // Stage B: the background AI summary finishes asynchronously and persists
    // the prose summary over the extractive one.
    const enhancedStatus = await waitForJobStatus({
      token: ownerToken,
      fileId,
      groupId,
      want: 'completed',
    })
    expect(enhancedStatus?.status).toBe('completed')
    expect(fetchSpy).toHaveBeenCalled()
    expect(fileRecord.aiSummary.meta.stage).toBe('ai-summary')
    expect(fileRecord.aiSummary.documentOverview).toBe(AI_SUMMARY_TEXT)

    // Repeated request reuses cached summary without hitting S3 or AI provider again
    const fetchCallsAfterEnhancement = fetchSpy.mock.calls.length
    const cachedRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(cachedRes.statusCode).toBe(200)
    expect(cachedRes.body.data.cached).toBe(true)
    expect(cachedRes.body.data.meta.stage).toBe('ai-summary')
    expect(getFileSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(fetchCallsAfterEnhancement)

    // Version bump invalidates cache and regenerates summary
    fileRecord.version = 2
    const regenRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(regenRes.statusCode).toBe(200)
    expect(regenRes.body.data.cached).toBe(false)
    expect(regenRes.body.data.meta.stage).toBe('extractive')
    expect(regenRes.body.data.version).toBe(2)
    expect(getFileSpy).toHaveBeenCalledTimes(2)

    await waitForJobStatus({ token: ownerToken, fileId, groupId, want: 'completed' })
    expect(fileRecord.aiSummary.meta.stage).toBe('ai-summary')
    expect(fileRecord.aiSummary.meta.version).toBe(2)
  })

  it('retries a truncated or malformed chunk once, then fails explicitly if retry also fails', async () => {
    const longText = Array.from({ length: 6 }, (_, idx) => `Section ${idx + 1}: ` + 'B'.repeat(220)).join('\n\n')
    const chunks = splitTextIntoChunks(longText, 500, 50)
    expect(chunks.length).toBeGreaterThanOrEqual(3)

    // Case 1: chunk 2 truncates on attempt 1, succeeds on attempt 2
    let chunk2Calls = 0
    const retrySucceedsFetch = jest.fn(async (_url, init) => {
      const body = JSON.parse(init.body)
      const prompt = body.messages[1].content
      const isSynthesis = prompt.includes('combined section summaries')
      if (isSynthesis) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            message: { role: 'assistant', content: JSON.stringify(VALID_SUMMARY_PAYLOAD) },
          }),
        }
      }
      if (prompt.includes('section 2 of')) {
        chunk2Calls += 1
        if (chunk2Calls === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              done_reason: 'length',
              eval_count: 1200,
              message: { role: 'assistant', content: '{"sectionSummary":"Cut off' },
            }),
          }
        }
        // Retry prompt should ask for shorter output and boost num_predict
        expect(prompt).toContain('not valid, complete JSON')
        expect(body.options.num_predict).toBeGreaterThan(1200)
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          done_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              sectionSummary: 'Validated section summary.',
              keyPoints: ['Key point A'],
              importantTerms: [{ term: 'Scheduler', definition: 'Assigns CPU time.' }],
            }),
          },
        }),
      }
    })

    const recovered = await summarizeDocumentText(
      { text: longText, fileName: 'os.pdf', format: 'pdf' },
      {
        config: { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen3:4b', keepAlive: '10m' },
        fetchImpl: retrySucceedsFetch,
        chunkLimit: 500,
        chunkOverlap: 50,
      },
    )
    expect(chunk2Calls).toBe(2)
    expect(recovered.meta.modelCalls).toBe(chunks.length + 2)
    expect(recovered.overview.summary).toBe(VALID_SUMMARY_PAYLOAD.overview.summary)

    // Case 2: chunk 2 fails on both attempt 1 and retry -> explicit AI_CHUNK_UNREADABLE
    const alwaysBrokenFetch = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      if (prompt.includes('section 2 of')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            done_reason: 'stop',
            message: { role: 'assistant', content: '{"sectionSummary":"only-summary-no-points"}' },
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          done_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              sectionSummary: 'Chunk 1 ok.',
              keyPoints: ['Point 1'],
              importantTerms: [],
            }),
          },
        }),
      }
    })

    const failure = await summarizeDocumentText(
      { text: longText, fileName: 'os.pdf', format: 'pdf' },
      {
        config: { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen3:4b', keepAlive: '10m' },
        fetchImpl: alwaysBrokenFetch,
        chunkLimit: 500,
        chunkOverlap: 50,
      },
    ).then(() => null, (err) => err)

    expect(failure).toMatchObject({
      name: 'AISummaryError',
      statusCode: 502,
      code: 'AI_CHUNK_UNREADABLE',
      details: { stage: 'chunk', chunk: 2, totalChunks: chunks.length },
    })
  })

  it('caches completed chunks, resumes failed runs without repeating completed chunks, and isolates cache by version/model', async () => {
    const longText = Array.from({ length: 6 }, (_, idx) => `Chapter ${idx + 1}: ` + 'C'.repeat(220)).join('\n\n')
    const chunks = splitTextIntoChunks(longText, 500, 50)
    expect(chunks.length).toBeGreaterThanOrEqual(3)

    const store = new Map()
    jest.spyOn(FileChunkSummary, 'findOne').mockImplementation(({ cacheKey }) => ({
      lean: async () => store.get(cacheKey) || null,
    }))
    jest.spyOn(FileChunkSummary, 'updateOne').mockImplementation(async ({ cacheKey }, { $set }) => {
      store.set(cacheKey, { ...$set, cacheKey, updatedAt: new Date() })
    })

    const fileId = new mongoose.Types.ObjectId().toString()
    const groupId = new mongoose.Types.ObjectId().toString()
    const chunkCache = createChunkSummaryCache({ fileId, groupId, documentVersion: 1 })
    const config = { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen3:4b', keepAlive: '10m' }

    // First run: fail on chunk 3 (after chunks 1 and 2 succeed and are cached)
    let failChunk3 = true
    const progressEvents = []
    const fetchSpy = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      if (prompt.includes('combined section summaries')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            done_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(VALID_SUMMARY_PAYLOAD) },
          }),
        }
      }
      if (failChunk3 && prompt.includes('section 3 of')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            done_reason: 'length',
            eval_count: 1200,
            message: { role: 'assistant', content: '{"sectionSummary":"truncated' },
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          done_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              sectionSummary: 'Cached-ready chunk summary.',
              keyPoints: ['Chunk insight'],
              importantTerms: [{ term: 'Mutex', definition: 'Mutual exclusion lock.' }],
            }),
          },
        }),
      }
    })

    await expect(
      summarizeDocumentText(
        { text: longText, fileName: 'os-notes.pdf', format: 'pdf' },
        {
          config,
          fetchImpl: fetchSpy,
          chunkLimit: 500,
          chunkOverlap: 50,
          cacheScope: { fileId, documentVersion: 1 },
          chunkCache,
          onProgress: (ev) => progressEvents.push(ev),
        },
      ),
    ).rejects.toMatchObject({ code: 'AI_CHUNK_UNREADABLE' })

    // Chunks 1 and 2 were validated and persisted; chunk 3 was NOT cached
    expect(store.size).toBe(2)
    expect(progressEvents.some((e) => e.stage === 'processing-section' && e.currentSection === 2)).toBe(true)

    // Resume run: chunks 1 and 2 are reused from cache, only remaining chunks + synthesis hit Ollama
    failChunk3 = false
    fetchSpy.mockClear()
    const resumed = await summarizeDocumentText(
      { text: longText, fileName: 'os-notes.pdf', format: 'pdf' },
      {
        config,
        fetchImpl: fetchSpy,
        chunkLimit: 500,
        chunkOverlap: 50,
        cacheScope: { fileId, documentVersion: 1 },
        chunkCache,
      },
    )

    expect(resumed.meta.chunksCached).toBe(2)
    expect(resumed.meta.modelCalls).toBe(chunks.length - 2 + 1)
    expect(fetchSpy).toHaveBeenCalledTimes(chunks.length - 2 + 1)

    // Document version bump invalidates cache keys so nothing stale is reused
    const v2Cache = createChunkSummaryCache({ fileId, groupId, documentVersion: 2 })
    fetchSpy.mockClear()
    const v2Summary = await summarizeDocumentText(
      { text: longText, fileName: 'os-notes.pdf', format: 'pdf' },
      {
        config,
        fetchImpl: fetchSpy,
        chunkLimit: 500,
        chunkOverlap: 50,
        cacheScope: { fileId, documentVersion: 2 },
        chunkCache: v2Cache,
      },
    )
    expect(v2Summary.meta.chunksCached).toBe(0)
    expect(v2Summary.meta.modelCalls).toBe(chunks.length + 1)
    expect(
      buildChunkCacheKey({ fileId, documentVersion: 1, chunkHash: 'h', provider: 'ollama', model: 'qwen3:4b' }),
    ).not.toBe(
      buildChunkCacheKey({ fileId, documentVersion: 2, chunkHash: 'h', provider: 'ollama', model: 'qwen3:4b' }),
    )

    // If synthesis fails on v3 after all chunks succeed, retrying reuses ALL cached chunks and only runs synthesis
    const v3Cache = createChunkSummaryCache({ fileId, groupId, documentVersion: 3 })
    let failSynthesis = true
    const synthFailFetch = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      if (prompt.includes('combined section summaries')) {
        if (failSynthesis) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              done_reason: 'stop',
              message: { role: 'assistant', content: '{"overview":{}}' },
            }),
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            done_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(VALID_SUMMARY_PAYLOAD) },
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          done_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              sectionSummary: 'Valid v3 chunk.',
              keyPoints: ['Point'],
              importantTerms: [],
            }),
          },
        }),
      }
    })

    await expect(
      summarizeDocumentText(
        { text: longText, fileName: 'os-notes.pdf', format: 'pdf' },
        {
          config,
          fetchImpl: synthFailFetch,
          chunkLimit: 500,
          chunkOverlap: 50,
          cacheScope: { fileId, documentVersion: 3 },
          chunkCache: v3Cache,
        },
      ),
    ).rejects.toMatchObject({
      code: 'AI_INCOMPLETE_RESPONSE',
      details: { stage: 'final-synthesis', chunksCompleted: chunks.length },
    })

    failSynthesis = false
    synthFailFetch.mockClear()
    const synthRecovered = await summarizeDocumentText(
      { text: longText, fileName: 'os-notes.pdf', format: 'pdf' },
      {
        config,
        fetchImpl: synthFailFetch,
        chunkLimit: 500,
        chunkOverlap: 50,
        cacheScope: { fileId, documentVersion: 3 },
        chunkCache: v3Cache,
      },
    )
    expect(synthRecovered.meta.chunksCached).toBe(chunks.length)
    expect(synthRecovered.meta.modelCalls).toBe(1)
    expect(synthFailFetch).toHaveBeenCalledTimes(1)
  })

  it('enforces authorization and user isolation on GET /api/files/:id/summarize/progress', async () => {
    process.env.JWT_SECRET = 'progress-test-secret'

    const groupId = new mongoose.Types.ObjectId().toString()
    const userAId = new mongoose.Types.ObjectId().toString()
    const userBId = new mongoose.Types.ObjectId().toString()
    const outsiderId = new mongoose.Types.ObjectId().toString()
    const fileId = new mongoose.Types.ObjectId().toString()

    jest.spyOn(Membership, 'findOne').mockImplementation(async (query) => {
      if (String(query.userId) === outsiderId) return null
      return { status: 'active', role: 'student' }
    })
    jest.spyOn(File, 'findById').mockResolvedValue({
      _id: fileId,
      groupId,
      uploadedBy: userAId,
      sharedWith: [],
      permissions: ['view'],
    })

    const progressRoute = fileRoutes.stack.find(
      (layer) => layer.route?.path === '/:id/summarize/progress' && layer.route.methods?.get,
    )
    expect(progressRoute).toBeDefined()

    setSummaryProgress(userAId, fileId, {
      stage: 'processing-section',
      currentSection: 2,
      totalSections: 4,
      cachedSections: 1,
    })

    const userAToken = jwt.sign({ userId: userAId }, process.env.JWT_SECRET)
    const userBToken = jwt.sign({ userId: userBId }, process.env.JWT_SECRET)
    const outsiderToken = jwt.sign({ userId: outsiderId }, process.env.JWT_SECRET)

    expect((await invokeProgressPipeline({ token: null, fileId, groupId })).statusCode).toBe(401)
    expect((await invokeProgressPipeline({ token: outsiderToken, fileId, groupId })).statusCode).toBe(403)

    const userARes = await invokeProgressPipeline({ token: userAToken, fileId, groupId })
    expect(userARes.statusCode).toBe(200)
    expect(userARes.body.data).toMatchObject({
      stage: 'processing-section',
      currentSection: 2,
      totalSections: 4,
      cachedSections: 1,
    })

    // User B does not see User A's in-flight progress
    const userBRes = await invokeProgressPipeline({ token: userBToken, fileId, groupId })
    expect(userBRes.statusCode).toBe(200)
    expect(userBRes.body.data).toEqual({ stage: 'idle' })
  })

  it('registers GET /api/files/:id/summarize/status', () => {
    const statusRoute = fileRoutes.stack.find(
      (layer) => layer.route?.path === '/:id/summarize/status' && layer.route.methods?.get,
    )
    expect(statusRoute).toBeDefined()
  })

  it('deduplicates concurrent summarize requests and reports job status', async () => {
    process.env.JWT_SECRET = 'dedup-test-secret'
    process.env.AI_PROVIDER = 'ollama'
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434'
    process.env.OLLAMA_MODEL = 'qwen3:4b'

    const groupId = new mongoose.Types.ObjectId().toString()
    const ownerId = new mongoose.Types.ObjectId().toString()
    const fileId = new mongoose.Types.ObjectId().toString()

    const fileRecord = {
      _id: fileId,
      name: 'dedup-notes.txt',
      originalName: 'dedup-notes.txt',
      mimeType: 'text/plain',
      size: 120,
      storageKey: 'groups/g/files/dedup-notes.txt',
      groupId,
      uploadedBy: ownerId,
      sharedWith: [ownerId],
      permissions: ['view', 'download'],
      version: 1,
      aiSummary: null,
      aiSummaryVersion: null,
      aiSummaryGeneratedAt: null,
      save: jest.fn(async function save() { return this }),
    }

    jest.spyOn(Membership, 'findOne').mockResolvedValue({ status: 'active', role: 'student' })
    jest.spyOn(File, 'findById').mockResolvedValue(fileRecord)
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})
    // Slow storage keeps the initial job window open so the duplicate POST lands
    // while the first request still holds the file/version lock.
    const getFileSpy = jest.spyOn(storageService, 'getFile').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
      return {
        Body: Buffer.from(
          'Process scheduling coordinates CPU allocation across ready processes in an operating system.',
          'utf8',
        ),
      }
    })

    const fetchSpy = mockProviderFetch()
    globalThis.fetch = fetchSpy

    const ownerToken = jwt.sign({ userId: ownerId, email: 'owner@test.edu' }, process.env.JWT_SECRET)

    expect((await invokeStatusPipeline({ token: ownerToken, fileId, groupId })).body.data.status).toBe('idle')

    const firstPromise = invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const runningStatus = await invokeStatusPipeline({ token: ownerToken, fileId, groupId })
    expect(runningStatus.body.data.status).toBe('running')

    const secondPromise = invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    const [firstRes, secondRes] = await Promise.all([firstPromise, secondPromise])

    const responses = [firstRes, secondRes]
    expect(responses.map((res) => res.statusCode).sort()).toEqual([200, 202])
    const duplicateRes = responses.find((res) => res.statusCode === 202)
    expect(duplicateRes.body.code).toBe('SUMMARY_IN_PROGRESS')
    expect(duplicateRes.body.data.status).toBe('running')

    // Only one extraction ran; the duplicate never reached storage or the model.
    expect(getFileSpy).toHaveBeenCalledTimes(1)

    const completedStatus = await waitForJobStatus({
      token: ownerToken,
      fileId,
      groupId,
      want: 'completed',
    })
    expect(completedStatus?.status).toBe('completed')
    // Exactly one enhancement call ran for the single job.
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('releases the job lock when the initial summarization fails so a retry can succeed', async () => {
    process.env.JWT_SECRET = 'retry-test-secret'
    process.env.AI_PROVIDER = 'ollama'
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434'
    process.env.OLLAMA_MODEL = 'qwen3:4b'

    const groupId = new mongoose.Types.ObjectId().toString()
    const ownerId = new mongoose.Types.ObjectId().toString()
    const fileId = new mongoose.Types.ObjectId().toString()

    const fileRecord = {
      _id: fileId,
      name: 'retry-notes.txt',
      originalName: 'retry-notes.txt',
      mimeType: 'text/plain',
      size: 120,
      storageKey: 'groups/g/files/retry-notes.txt',
      groupId,
      uploadedBy: ownerId,
      sharedWith: [ownerId],
      permissions: ['view', 'download'],
      version: 1,
      aiSummary: null,
      aiSummaryVersion: null,
      aiSummaryGeneratedAt: null,
      save: jest.fn(async function save() { return this }),
    }

    jest.spyOn(Membership, 'findOne').mockResolvedValue({ status: 'active', role: 'student' })
    jest.spyOn(File, 'findById').mockResolvedValue(fileRecord)
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})

    let storageFails = true
    const getFileSpy = jest.spyOn(storageService, 'getFile').mockImplementation(async () => {
      if (storageFails) throw new Error('storage unavailable')
      return {
        Body: Buffer.from(
          'Deadlock prevention uses lock ordering so concurrent transactions acquire resources consistently.',
          'utf8',
        ),
      }
    })
    globalThis.fetch = mockProviderFetch()

    const ownerToken = jwt.sign({ userId: ownerId, email: 'owner@test.edu' }, process.env.JWT_SECRET)

    const failedRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(failedRes.statusCode).toBe(500)

    const failedStatus = await invokeStatusPipeline({ token: ownerToken, fileId, groupId })
    expect(failedStatus.body.data.status).toBe('failed')

    // The lock was released: an immediate retry is not rejected with 202.
    storageFails = false
    const retryRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(retryRes.statusCode).toBe(200)
    expect(retryRes.body.data.meta.stage).toBe('extractive')
    expect(getFileSpy).toHaveBeenCalledTimes(2)

    const completedStatus = await waitForJobStatus({
      token: ownerToken,
      fileId,
      groupId,
      want: 'completed',
    })
    expect(completedStatus?.status).toBe('completed')
    expect(fileRecord.aiSummary.meta.stage).toBe('ai-summary')
  })

  it('keeps the extractive summary when AI summarization fails and retries without re-extracting', async () => {
    process.env.JWT_SECRET = 'enhance-retry-secret'
    process.env.AI_PROVIDER = 'ollama'
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434'
    process.env.OLLAMA_MODEL = 'qwen3:4b'

    const groupId = new mongoose.Types.ObjectId().toString()
    const ownerId = new mongoose.Types.ObjectId().toString()
    const fileId = new mongoose.Types.ObjectId().toString()

    const fileRecord = {
      _id: fileId,
      name: 'enhance-retry.txt',
      originalName: 'enhance-retry.txt',
      mimeType: 'text/plain',
      size: 120,
      storageKey: 'groups/g/files/enhance-retry.txt',
      groupId,
      uploadedBy: ownerId,
      sharedWith: [ownerId],
      permissions: ['view', 'download'],
      version: 1,
      aiSummary: null,
      aiSummaryVersion: null,
      aiSummaryGeneratedAt: null,
      save: jest.fn(async function save() { return this }),
    }

    jest.spyOn(Membership, 'findOne').mockResolvedValue({ status: 'active', role: 'student' })
    jest.spyOn(File, 'findById').mockResolvedValue(fileRecord)
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})
    const getFileSpy = jest.spyOn(storageService, 'getFile').mockResolvedValue({
      Body: Buffer.from(
        'Virtual memory uses paging so processes can exceed physical RAM limits safely.',
        'utf8',
      ),
    })

    let aiSummaryFails = true
    const fetchSpy = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      const content = aiSummaryFails || !isAiSummaryPrompt(prompt)
        ? 'not valid json'
        : JSON.stringify({ summary: AI_SUMMARY_TEXT })
      return {
        ok: true,
        status: 200,
        json: async () => ({ message: { role: 'assistant', content } }),
      }
    })
    globalThis.fetch = fetchSpy

    const ownerToken = jwt.sign({ userId: ownerId, email: 'owner@test.edu' }, process.env.JWT_SECRET)

    const firstRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(firstRes.statusCode).toBe(200)
    expect(firstRes.body.data.meta.stage).toBe('extractive')

    // AI summarization fails asynchronously; the extractive summary stays saved.
    const failedStatus = await waitForJobStatus({
      token: ownerToken,
      fileId,
      groupId,
      want: 'failed',
    })
    expect(failedStatus?.status).toBe('failed')
    expect(fileRecord.aiSummary.meta.stage).toBe('extractive')
    expect(fileRecord.aiSummary.overview.summary).toBeTruthy()

    // A new POST returns the cached extractive summary and retries only the
    // AI summary — document extraction is not repeated.
    aiSummaryFails = false
    fetchSpy.mockClear()
    const retryRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(retryRes.statusCode).toBe(200)
    expect(retryRes.body.data.cached).toBe(true)
    expect(retryRes.body.data.meta.stage).toBe('extractive')
    expect(getFileSpy).toHaveBeenCalledTimes(1)

    const completedStatus = await waitForJobStatus({
      token: ownerToken,
      fileId,
      groupId,
      want: 'completed',
    })
    expect(completedStatus?.status).toBe('completed')
    expect(fetchSpy).toHaveBeenCalled()
    expect(fileRecord.aiSummary.meta.stage).toBe('ai-summary')
    expect(getFileSpy).toHaveBeenCalledTimes(1)
  })

  it('enforces the overall job deadline across retry attempts', async () => {
    const config = {
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'qwen3:4b',
      keepAlive: '10m',
    }

    // A deadline already in the past fails before any provider call.
    const idleFetch = jest.fn()
    await expect(
      summarizeDocumentText(
        { text: 'A document long enough to require summarization.' },
        { config, fetchImpl: idleFetch, jobDeadline: Date.now() - 1000 },
      ),
    ).rejects.toMatchObject({ statusCode: 504, code: 'AI_JOB_TIMEOUT' })
    expect(idleFetch).not.toHaveBeenCalled()

    // When the deadline expires between attempts, the retry sees AI_JOB_TIMEOUT
    // instead of receiving a fresh per-request timeout.
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const expiringFetch = jest.fn(async () => {
      nowSpy.mockReturnValue(1_010_000)
      return {
        ok: true,
        status: 200,
        json: async () => ({ message: { content: 'not valid json' } }),
      }
    })

    await expect(
      summarizeDocumentText(
        { text: 'A document long enough to require summarization.' },
        {
          config,
          fetchImpl: expiringFetch,
          jobTimeoutMs: 5000,
        },
      ),
    ).rejects.toMatchObject({ statusCode: 504, code: 'AI_JOB_TIMEOUT' })
    expect(expiringFetch).toHaveBeenCalledTimes(1)
  })

  it('builds a fast extractive summary with sections, definitions, formulas, and terms', () => {
    const documentText = [
      '1. Introduction',
      '',
      'Operating systems manage hardware resources for user programs.',
      'A process is defined as a running instance of a program in execution.',
      'The scheduler determines which process runs next on the CPU.',
      '',
      '2. Process Scheduling',
      '',
      'CPU scheduling algorithms decide the order of process execution.',
      'A mutex is a mutual exclusion lock that prevents concurrent access.',
      'Waiting time = turnaround time - burst time - response considerations.',
      'For example, round robin gives each process a small time quantum.',
      'Therefore, scheduling directly affects system responsiveness and fairness.',
      '',
      '3. Memory Management',
      '',
      'Virtual memory extends RAM using disk storage through paging.',
      'Page replacement policies such as LRU decide which page to evict.',
      'In conclusion, memory management balances capacity and performance.',
    ].join('\n')

    const summary = buildExtractiveSummary({
      text: documentText,
      fileName: 'os-notes.txt',
      format: 'txt',
    })

    expect(summary.meta.stage).toBe('extractive')
    expect(summary.meta.method).toBe('tfidf-extractive')
    expect(summary.documentOverview).toBeTruthy()
    expect(summary.mainTopics.length).toBeGreaterThan(0)
    expect(summary.sectionSummaries.length).toBeGreaterThanOrEqual(2)
    expect(summary.sectionSummaries.some((s) => /Scheduling/i.test(s.heading))).toBe(true)
    expect(summary.definitions.some((d) => /mutex/i.test(d.term))).toBe(true)
    expect(summary.formulas.length).toBeGreaterThan(0)
    expect(summary.formulas.some((f) => f.includes('Waiting time'))).toBe(true)
    expect(summary.examples.length).toBeGreaterThan(0)
    expect(summary.takeaways.length).toBeGreaterThan(0)
    expect(summary.keyConcepts.length).toBeGreaterThan(0)
    // Legacy fields stay populated for older clients.
    expect(summary.overview.summary).toBe(summary.documentOverview)
    expect(summary.keyPoints.length).toBeGreaterThan(0)
    expect(summary.importantTerms.length).toBeGreaterThan(0)
    expect(summary.conclusion.takeaway).toBeTruthy()
    expect(summary.meta.insufficientText).toBe(false)
  })

  it('flags extractive summaries built from insufficient text', () => {
    const summary = buildExtractiveSummary({
      text: 'Short note. Only two sentences exist here.',
      fileName: 'tiny.txt',
      format: 'txt',
    })
    expect(summary.meta.insufficientText).toBe(true)
    expect(summary.meta.sentenceCount).toBeLessThan(3)
  })

  it('generates a single-chunk AI prose summary through one provider call', async () => {
    const fetchSpy = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      expect(prompt).toContain('Write a study summary of the document')
      expect(prompt).toContain('deadlocks')
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: { role: 'assistant', content: JSON.stringify({ summary: AI_SUMMARY_TEXT }) },
        }),
      }
    })

    const result = await generateAiProseSummary({
      text: 'Deadlocks occur when processes wait on each other indefinitely. A deadlock requires mutual exclusion and circular wait.',
      fileName: 'deadlocks.txt',
      config: {
        provider: 'ollama',
        baseUrl: 'http://localhost:11434',
        model: 'qwen3:1.7b',
        keepAlive: '10m',
      },
      fetchImpl: fetchSpy,
      env: {},
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(result.prose).toBe(AI_SUMMARY_TEXT)
    expect(result.wordCount).toBeGreaterThan(0)
    expect(result.chunksProcessed).toBe(1)
    expect(result.modelCalls).toBe(1)
    expect(result.provider).toBe('ollama')
    expect(result.model).toBe('qwen3:1.7b')
  })

  it('map-reduces a multi-chunk document into one combined prose summary', async () => {
    // ~14k chars per chunk -> the text below produces multiple chunks.
    const chunkText = Array.from(
      { length: 30 },
      (_, i) => `Section ${i + 1}. The scheduler manages ready queue ordering and CPU allocation policy for process ${i + 1}.`,
    ).join(' ')
    const text = chunkText.repeat(40) // well over one chunk

    const prompts = []
    const fetchSpy = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      prompts.push(prompt)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: {
            role: 'assistant',
            content: JSON.stringify({ summary: `Part summary ${prompts.length} covering scheduling.` }),
          },
        }),
      }
    })

    const result = await generateAiProseSummary({
      text,
      fileName: 'os-notes.txt',
      config: {
        provider: 'ollama',
        baseUrl: 'http://localhost:11434',
        model: 'qwen3:1.7b',
        keepAlive: '10m',
      },
      fetchImpl: fetchSpy,
      env: {},
      // Small chunks so the test stays fast while still exercising map-reduce.
      chunkChars: 6000,
    })

    const chunks = splitTextIntoChunks(text, 6000, 400)
    expect(chunks.length).toBeGreaterThan(1)
    // One call per chunk plus one combine call.
    expect(fetchSpy).toHaveBeenCalledTimes(chunks.length + 1)
    expect(prompts.some((p) => p.includes('Summarize part'))).toBe(true)
    expect(prompts.some((p) => p.includes('Part summaries:'))).toBe(true)
    expect(result.chunksProcessed).toBe(chunks.length)
    expect(result.modelCalls).toBe(chunks.length + 1)
    expect(result.prose).toContain('Part summary')
  }, 20000)

  it('reuses cached chunk summaries on retry instead of regenerating them', async () => {
    // Multi-chunk text so the map phase populates the chunk cache.
    const text = Array.from(
      { length: 20 },
      (_, i) => `Deadlock section ${i + 1}: processes wait on each other indefinitely when circular wait and hold-and-wait conditions combine.`,
    ).join(' ')
    const cache = new Map()
    const chunkCache = {
      get: jest.fn(async (key) => cache.get(key) || null),
      set: jest.fn(async (key, value) => { cache.set(key, { summary: value.summary }) }),
    }

    const fetchSpy = jest.fn(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content
      const isCombine = prompt.includes('Part summaries:')
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: {
            role: 'assistant',
            content: JSON.stringify({
              summary: isCombine ? AI_SUMMARY_TEXT : `Chunk notes ${fetchSpy.mock.calls.length}.`,
            }),
          },
        }),
      }
    })
    const config = {
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'qwen3:1.7b',
      keepAlive: '10m',
    }
    const chunkChars = 800
    const expectedChunks = splitTextIntoChunks(text, chunkChars, 400).length
    const baseArgs = {
      text,
      fileName: 'deadlocks.txt',
      config,
      fetchImpl: fetchSpy,
      env: {},
      chunkChars,
      cacheScope: { fileId: 'f1', documentVersion: 1 },
      chunkCache,
    }

    await generateAiProseSummary(baseArgs)
    const callsAfterFirst = fetchSpy.mock.calls.length
    expect(callsAfterFirst).toBe(expectedChunks + 1)
    expect(chunkCache.set).toHaveBeenCalledTimes(expectedChunks)

    // Second run: every chunk summary comes from cache -> only the combine
    // call hits the provider.
    const result = await generateAiProseSummary(baseArgs)
    expect(fetchSpy).toHaveBeenCalledTimes(callsAfterFirst + 1)
    expect(result.cachedChunks).toBe(expectedChunks)
    expect(result.prose).toBe(AI_SUMMARY_TEXT)
  }, 20000)

  const ollamaIntegrationTest =
    process.env.RUN_OLLAMA_INTEGRATION === 'true' ? it : it.skip

  ollamaIntegrationTest('summarizes a real uploaded TXT fixture through the StudySphere controller using local Ollama', async () => {
    process.env.JWT_SECRET = 'ollama-integration-secret'
    process.env.AI_PROVIDER = 'ollama'
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434'
    process.env.OLLAMA_MODEL = 'qwen3:4b'
    process.env.OLLAMA_KEEP_ALIVE = '10m'
    process.env.AI_REQUEST_TIMEOUT_MS = '360000'

    const groupId = new mongoose.Types.ObjectId().toString()
    const ownerId = new mongoose.Types.ObjectId().toString()
    const fileId = new mongoose.Types.ObjectId().toString()
    const fileRecord = {
      _id: fileId,
      name: 'photosynthesis-study-note.txt',
      originalName: 'photosynthesis-study-note.txt',
      mimeType: 'text/plain',
      size: 272,
      storageKey: 'test-fixtures/photosynthesis-study-note.txt',
      groupId,
      uploadedBy: ownerId,
      sharedWith: [ownerId],
      permissions: ['view', 'download'],
      version: 1,
      aiSummary: null,
      aiSummaryVersion: null,
      aiSummaryGeneratedAt: null,
      save: jest.fn(async function save() { return this }),
    }

    jest.spyOn(Membership, 'findOne').mockResolvedValue({ status: 'active', role: 'student' })
    jest.spyOn(File, 'findById').mockResolvedValue(fileRecord)
    jest.spyOn(AuditLog, 'create').mockResolvedValue({})
    jest.spyOn(storageService, 'getFile').mockResolvedValue({
      Body: Buffer.from(
        'Photosynthesis is the process by which green plants convert light energy into chemical energy. Chlorophyll in chloroplasts absorbs light. During the light-dependent reactions, water molecules are split and oxygen is released. The Calvin cycle uses carbon dioxide and energy carriers to produce sugars. The process stores energy in glucose and supports food chains.',
        'utf8',
      ),
    })

    const token = jwt.sign(
      { userId: ownerId, email: 'ollama-test@example.test' },
      process.env.JWT_SECRET,
    )
    const response = await invokeSummarizePipeline({ token, fileId, groupId })

    // Stage A returns the fast extractive summary without waiting for Ollama.
    expect(response.statusCode).toBe(200)
    expect(response.body.data.meta.stage).toBe('extractive')
    expect(response.body.data.meta.format).toBe('txt')
    expect(response.body.data.meta.version).toBe(1)
    expect(response.body.data.overview.summary).toBeTruthy()
    expect(response.body.data.keyPoints.length).toBeGreaterThan(0)
    expect(response.body.data.importantTerms).toBeInstanceOf(Array)
    expect(response.body.data.conclusion.takeaway).toBeTruthy()

    // Stage B generates the AI prose summary in the background with the real local model.
    const status = await waitForJobStatus({ token, fileId, groupId, want: 'completed', timeoutMs: 400000 })
    expect(status?.status).toBe('completed')
    expect(fileRecord.aiSummary.meta).toMatchObject({
      stage: 'ai-summary',
      provider: 'ollama',
      model: 'qwen3:4b',
      format: 'txt',
      version: 1,
    })
    expect(fileRecord.aiSummary.documentOverview).toBeTruthy()
  }, 420000)
})
