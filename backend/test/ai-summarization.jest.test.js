import { afterEach, describe, expect, it, jest } from '@jest/globals'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import AuditLog from '../src/models/AuditLog.js'
import File from '../src/models/file.js'
import Membership from '../src/models/Membership.js'
import authenticate from '../src/middleware/authMiddleware.js'
import authorizeGroup from '../src/middleware/authzMiddleware.js'
import { summarizeFile } from '../src/controllers/fileController.js'
import fileRoutes from '../src/routes/fileRoutes.js'
import storageService from '../src/services/storageService.js'
import {
  extractTextFromBuffer,
  MAX_SUMMARIZABLE_FILE_SIZE,
  normalizeExtractedText,
} from '../src/services/documentExtractionService.js'
import {
  AISummaryError,
  resolveAIConfig,
  splitTextIntoChunks,
  summarizeDocumentText,
} from '../src/services/aiSummaryService.js'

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

describe('Phase 1 — Document extraction & AI summarization', () => {
  const originalFetch = globalThis.fetch
  const originalEnv = { ...process.env }

  afterEach(() => {
    jest.restoreAllMocks()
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

  it('extracts text from DOCX and TXT and rejects empty or unsupported files', async () => {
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
      const prompt = body.contents[0].parts[0].text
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
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
        }),
      }
    })

    const result = await summarizeDocumentText(
      { text: longText, fileName: 'long-lecture.txt', format: 'txt' },
      {
        config: { provider: 'gemini', apiKey: 'test-key', model: 'gemini-2.5-flash' },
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

  it('handles AI provider timeouts, rate limits, invalid JSON, and missing keys', async () => {
    await expect(
      summarizeDocumentText(
        { text: 'Valid study notes content for testing.', fileName: 'notes.txt' },
        { env: {} },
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
    const config = resolveAIConfig({ GEMINI_API_KEY: 'test-key' })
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
      { env: { GEMINI_API_KEY: 'test-key' }, fetchImpl: fetchSpy },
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
    process.env.GEMINI_API_KEY = 'fake-backend-key'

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

    const fetchSpy = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_SUMMARY_PAYLOAD) }] } }],
      }),
    }))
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
    expect(firstRes.body.data.overview.summary).toBe(VALID_SUMMARY_PAYLOAD.overview.summary)
    expect(getFileSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Repeated request reuses cached summary without hitting S3 or AI provider again
    const cachedRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(cachedRes.statusCode).toBe(200)
    expect(cachedRes.body.data.cached).toBe(true)
    expect(getFileSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Version bump invalidates cache and regenerates summary
    fileRecord.version = 2
    const regenRes = await invokeSummarizePipeline({ token: ownerToken, fileId, groupId })
    expect(regenRes.statusCode).toBe(200)
    expect(regenRes.body.data.cached).toBe(false)
    expect(regenRes.body.data.version).toBe(2)
    expect(getFileSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})
