import { PDFParse } from 'pdf-parse'
import mammoth from 'mammoth'
import storageService from './storageService.js'

export const MAX_SUMMARIZABLE_FILE_SIZE = 25 * 1024 * 1024 // 25 MB
const MIN_MEANINGFUL_TEXT_CHARS = 25
const MIN_PDF_CHARS_PER_PAGE = 15

export class DocumentExtractionError extends Error {
  constructor(message, { statusCode = 422, code = 'EXTRACTION_ERROR' } = {}) {
    super(message)
    this.name = 'DocumentExtractionError'
    this.statusCode = statusCode
    this.code = code
  }
}

const getFileExtension = (file) => {
  const fileName = String(file?.originalName || file?.name || '').toLowerCase()
  const dotIndex = fileName.lastIndexOf('.')
  return dotIndex >= 0 ? fileName.slice(dotIndex) : ''
}

export const resolveDocumentFormat = (file) => {
  const mimeType = String(file?.mimeType || '').toLowerCase().split(';')[0].trim()
  const ext = getFileExtension(file)

  if (mimeType === 'application/pdf' || (ext === '.pdf' && (!mimeType || mimeType === 'application/octet-stream'))) {
    return 'pdf'
  }
  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    (ext === '.docx' && (!mimeType || mimeType === 'application/octet-stream'))
  ) {
    return 'docx'
  }
  if (
    mimeType === 'text/plain' ||
    mimeType === 'text/markdown' ||
    mimeType === 'text/x-markdown' ||
    ['.txt', '.md', '.markdown'].includes(ext)
  ) {
    if (ext && !['.txt', '.md', '.markdown', ''].includes(ext)) {
      return null
    }
    return 'txt'
  }

  return null
}

export const normalizeExtractedText = (rawText) => {
  if (typeof rawText !== 'string') return ''
  return rawText
    .replace(/\0/g, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const countMeaningfulCharacters = (text) =>
  (text.match(/[\p{L}\p{N}]/gu) || []).length

const streamBodyToBuffer = async (body) => {
  if (!body) {
    throw new DocumentExtractionError('File could not be retrieved from storage', {
      statusCode: 404,
      code: 'STORAGE_NOT_FOUND',
    })
  }
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body)
  if (typeof body === 'string') return Buffer.from(body, 'utf8')
  if (typeof body.transformToByteArray === 'function') {
    const bytes = await body.transformToByteArray()
    return Buffer.from(bytes)
  }
  if (typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = []
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }
  if (typeof body.transformToString === 'function') {
    return Buffer.from(await body.transformToString(), 'utf8')
  }
  if (typeof body.pipe === 'function') {
    return await new Promise((resolve, reject) => {
      const chunks = []
      body.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      body.on('end', () => resolve(Buffer.concat(chunks)))
      body.on('error', reject)
    })
  }

  throw new DocumentExtractionError('Unsupported file stream format from storage', {
    statusCode: 500,
    code: 'STORAGE_STREAM_ERROR',
  })
}

export const extractTextFromBuffer = async (buffer, file, deps = {}) => {
  const format = resolveDocumentFormat(file)
  if (!format) {
    throw new DocumentExtractionError(
      'AI summarization currently supports PDF, DOCX, and TXT/Markdown documents only.',
      { statusCode: 415, code: 'UNSUPPORTED_FORMAT' },
    )
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new DocumentExtractionError(
      'This document is empty and contains no readable text to summarize.',
      { statusCode: 422, code: 'EMPTY_DOCUMENT' },
    )
  }

  if (buffer.length > MAX_SUMMARIZABLE_FILE_SIZE) {
    throw new DocumentExtractionError(
      `This file exceeds the ${Math.round(MAX_SUMMARIZABLE_FILE_SIZE / (1024 * 1024))} MB limit for AI summarization.`,
      { statusCode: 413, code: 'FILE_TOO_LARGE' },
    )
  }

  let rawText = ''
  let pageCount = null

  if (format === 'txt') {
    rawText = buffer.toString('utf8')
  } else if (format === 'docx') {
    const extractDocx = deps.extractDocx || ((inputBuffer) => mammoth.extractRawText({ buffer: inputBuffer }))
    try {
      const result = await extractDocx(buffer)
      rawText = result?.value || ''
    } catch {
      throw new DocumentExtractionError(
        'Unable to read this DOCX document. The file may be corrupted or invalid.',
        { statusCode: 422, code: 'CORRUPTED_DOCUMENT' },
      )
    }
  } else if (format === 'pdf') {
    const parsePdf = deps.parsePdf || (async (inputBuffer) => {
      const parser = new PDFParse({ data: inputBuffer, verbosity: 0 })
      try {
        const result = await parser.getText()
        // pdf-parse v2 inserts "-- X of Y --" page footers when joining pages
        const cleanedPages = Array.isArray(result?.pages)
          ? result.pages.map((page) => page?.text || '').join('\n\n')
          : (result?.text || '')
        return {
          text: cleanedPages,
          total: result?.total ?? result?.pages?.length ?? 0,
        }
      } finally {
        await parser.destroy().catch(() => {})
      }
    })

    try {
      const result = await parsePdf(buffer)
      rawText = result?.text || ''
      pageCount = Number.isFinite(result?.total) ? result.total : null
    } catch {
      throw new DocumentExtractionError(
        'Unable to read this PDF document. It may be corrupted, malformed, or password-protected.',
        { statusCode: 422, code: 'CORRUPTED_DOCUMENT' },
      )
    }
  }

  const normalizedText = normalizeExtractedText(rawText)
  const meaningfulChars = countMeaningfulCharacters(normalizedText)

  if (format === 'pdf') {
    const isLikelyScanned =
      meaningfulChars < MIN_MEANINGFUL_TEXT_CHARS ||
      (pageCount && pageCount > 0 && meaningfulChars / pageCount < MIN_PDF_CHARS_PER_PAGE && meaningfulChars < 80)

    if (isLikelyScanned) {
      throw new DocumentExtractionError(
        'This PDF appears to be scanned or image-based without selectable text. OCR is not supported yet, so an AI summary cannot be generated.',
        { statusCode: 422, code: 'SCANNED_PDF' },
      )
    }
  } else if (meaningfulChars < MIN_MEANINGFUL_TEXT_CHARS) {
    throw new DocumentExtractionError(
      'This document does not contain enough readable text to generate a meaningful summary.',
      { statusCode: 422, code: 'EMPTY_DOCUMENT' },
    )
  }

  return {
    format,
    text: normalizedText,
    characterCount: normalizedText.length,
    wordCount: normalizedText.split(/\s+/).filter(Boolean).length,
    pageCount,
  }
}

export const extractTextFromStoredFile = async (file, deps = {}) => {
  const format = resolveDocumentFormat(file)
  if (!format) {
    throw new DocumentExtractionError(
      'AI summarization currently supports PDF, DOCX, and TXT/Markdown documents only.',
      { statusCode: 415, code: 'UNSUPPORTED_FORMAT' },
    )
  }

  if (typeof file?.size === 'number' && file.size > MAX_SUMMARIZABLE_FILE_SIZE) {
    throw new DocumentExtractionError(
      `This file exceeds the ${Math.round(MAX_SUMMARIZABLE_FILE_SIZE / (1024 * 1024))} MB limit for AI summarization.`,
      { statusCode: 413, code: 'FILE_TOO_LARGE' },
    )
  }

  if (!file?.storageKey) {
    throw new DocumentExtractionError('File storage location not found', {
      statusCode: 404,
      code: 'STORAGE_NOT_FOUND',
    })
  }

  const getFile = deps.getFile || ((storageKey) => storageService.getFile(storageKey))
  const storedFile = await getFile(file.storageKey)
  const buffer = await streamBodyToBuffer(storedFile?.Body)

  return extractTextFromBuffer(buffer, file, deps)
}
