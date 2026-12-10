const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'
const DEFAULT_TIMEOUT_MS = 30000
export const CHUNK_CHAR_LIMIT = 18000
export const CHUNK_OVERLAP_CHARS = 600
export const MAX_DOCUMENT_CHARS = 240000
export const MAX_CHUNKS = 14

export class AISummaryError extends Error {
  constructor(message, { statusCode = 502, code = 'AI_SUMMARY_ERROR' } = {}) {
    super(message)
    this.name = 'AISummaryError'
    this.statusCode = statusCode
    this.code = code
  }
}

export const resolveAIConfig = (env = process.env) => {
  const preferred = String(env.AI_PROVIDER || '').trim().toLowerCase()
  const geminiKey = env.GEMINI_API_KEY?.trim()
  const openaiKey = env.OPENAI_API_KEY?.trim()

  if (preferred === 'openai' || (!preferred && !geminiKey && openaiKey)) {
    if (!openaiKey) {
      throw new AISummaryError(
        'OpenAI API key is missing. Set OPENAI_API_KEY in backend/.env.',
        { statusCode: 503, code: 'AI_NOT_CONFIGURED' },
      )
    }
    return {
      provider: 'openai',
      apiKey: openaiKey,
      model: env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
    }
  }

  if (geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    }
  }

  throw new AISummaryError(
    'AI summarization is not configured on the server. Set GEMINI_API_KEY (or OPENAI_API_KEY) in backend/.env.',
    { statusCode: 503, code: 'AI_NOT_CONFIGURED' },
  )
}

export const splitTextIntoChunks = (
  text,
  chunkLimit = CHUNK_CHAR_LIMIT,
  overlap = CHUNK_OVERLAP_CHARS,
) => {
  const normalized = String(text || '').trim()
  if (!normalized) return []
  if (normalized.length <= chunkLimit) return [normalized]

  const safeOverlap = Math.min(Math.max(0, overlap), Math.floor(chunkLimit / 3))
  const chunks = []
  let start = 0

  while (start < normalized.length) {
    let end = Math.min(start + chunkLimit, normalized.length)

    if (end < normalized.length) {
      const searchWindowStart = Math.max(start + Math.floor(chunkLimit * 0.6), start)
      const paragraphBreak = normalized.lastIndexOf('\n\n', end)
      const lineBreak = normalized.lastIndexOf('\n', end)
      const sentenceBreak = normalized.lastIndexOf('. ', end)

      if (paragraphBreak > searchWindowStart) {
        end = paragraphBreak
      } else if (lineBreak > searchWindowStart) {
        end = lineBreak
      } else if (sentenceBreak > searchWindowStart) {
        end = sentenceBreak + 1
      }
    }

    const slice = normalized.slice(start, end).trim()
    if (slice) chunks.push(slice)
    if (end >= normalized.length) break

    const nextStart = Math.max(end - safeOverlap, start + 1)
    start = nextStart
  }

  return chunks
}

const stripJsonCodeFence = (raw) => {
  const trimmed = String(raw || '').trim()
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fencedMatch ? fencedMatch[1].trim() : trimmed
}

const cleanString = (value) => (typeof value === 'string' ? value.trim() : '')

const cleanStringList = (value) => {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => cleanString(item))
    .filter(Boolean)
}

const cleanTermsList = (value) => {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const term = cleanString(item.term || item.name)
      const definition = cleanString(item.definition || item.explanation)
      if (!term || !definition) return null
      return { term, definition }
    })
    .filter(Boolean)
}

export const parseAndValidateSummaryPayload = (rawResponse) => {
  let parsed
  try {
    parsed = typeof rawResponse === 'string'
      ? JSON.parse(stripJsonCodeFence(rawResponse))
      : rawResponse
  } catch {
    throw new AISummaryError('AI provider returned an unreadable summary format.', {
      statusCode: 502,
      code: 'AI_INVALID_RESPONSE',
    })
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new AISummaryError('AI provider returned an empty summary payload.', {
      statusCode: 502,
      code: 'AI_INVALID_RESPONSE',
    })
  }

  const overviewObj = parsed.overview && typeof parsed.overview === 'object' ? parsed.overview : {}
  const conclusionObj = parsed.conclusion && typeof parsed.conclusion === 'object' ? parsed.conclusion : {}

  const summary = cleanString(overviewObj.summary || overviewObj.about)
  const objective = cleanString(overviewObj.objective || overviewObj.mainObjective)
  const coreConcepts = cleanStringList(overviewObj.coreConcepts || overviewObj.importantConcepts)
  const keyPoints = cleanStringList(parsed.keyPoints)
  const importantTerms = cleanTermsList(parsed.importantTerms)
  const takeaway = cleanString(conclusionObj.takeaway || conclusionObj.mainTakeaway)
  const significance = cleanString(conclusionObj.significance || conclusionObj.overallSignificance)

  if (!summary || !objective || keyPoints.length === 0 || !takeaway) {
    throw new AISummaryError(
      'AI summary response was incomplete. Please try summarizing again.',
      { statusCode: 502, code: 'AI_INCOMPLETE_RESPONSE' },
    )
  }

  return {
    overview: {
      summary,
      objective,
      coreConcepts,
    },
    keyPoints,
    importantTerms,
    conclusion: {
      takeaway,
      significance: significance || takeaway,
    },
  }
}

const parseChunkPayload = (rawResponse) => {
  let parsed
  try {
    parsed = typeof rawResponse === 'string'
      ? JSON.parse(stripJsonCodeFence(rawResponse))
      : rawResponse
  } catch {
    throw new AISummaryError('AI provider returned an unreadable intermediate chunk summary.', {
      statusCode: 502,
      code: 'AI_INVALID_RESPONSE',
    })
  }

  const sectionSummary = cleanString(parsed?.sectionSummary || parsed?.summary)
  const keyPoints = cleanStringList(parsed?.keyPoints)
  const importantTerms = cleanTermsList(parsed?.importantTerms)

  if (!sectionSummary && keyPoints.length === 0) {
    throw new AISummaryError('Intermediate AI chunk summary was empty.', {
      statusCode: 502,
      code: 'AI_INCOMPLETE_RESPONSE',
    })
  }

  return { sectionSummary, keyPoints, importantTerms }
}

const buildFinalSummaryPrompt = ({ fileName, text, isChunkSynthesis = false }) => {
  const sourceLabel = isChunkSynthesis
    ? 'the combined section summaries of the uploaded document'
    : 'the uploaded student study document'

  return [
    `You are an academic study assistant inside StudySphere.`,
    `Analyze ${sourceLabel} "${fileName}" and produce a clear, accurate, structured study summary.`,
    `CRITICAL GROUNDING RULES:`,
    `- Base every sentence strictly on the provided document content below.`,
    `- Do NOT invent facts, definitions, formulas, or conclusions that are not supported by the text.`,
    `- Return ONLY valid JSON matching the exact schema below (no markdown fences, no commentary).`,
    ``,
    `JSON schema:`,
    `{`,
    `  "overview": {`,
    `    "summary": "2-4 sentences explaining what the document is about.",`,
    `    "objective": "1-2 sentences stating the main objective or purpose of the document.",`,
    `    "coreConcepts": ["3 to 6 most important concepts covered"]`,
    `  },`,
    `  "keyPoints": ["4 to 8 clear, informative bullet points covering key arguments, explanations, and findings"],`,
    `  "importantTerms": [`,
    `    { "term": "Term or concept from the document", "definition": "Concise definition/explanation grounded in the text" }`,
    `  ],`,
    `  "conclusion": {`,
    `    "takeaway": "1-3 sentences summarizing the main takeaway.",`,
    `    "significance": "1-2 sentences explaining the overall significance and final understanding."`,
    `  }`,
    `}`,
    ``,
    `Document content:`,
    `"""`,
    text,
    `"""`,
  ].join('\n')
}

const buildChunkPrompt = ({ fileName, chunkText, chunkIndex, totalChunks }) => [
  `You are summarizing part ${chunkIndex + 1} of ${totalChunks} of the study document "${fileName}".`,
  `Extract only information explicitly present in this section. Do NOT fabricate outside facts.`,
  `Return ONLY valid JSON matching this schema:`,
  `{`,
  `  "sectionSummary": "Concise summary of this section's main topic, objective, and ideas",`,
  `  "keyPoints": ["Important points, arguments, or findings from this section"],`,
  `  "importantTerms": [{ "term": "Technical term or concept", "definition": "Explanation from this section" }]`,
  `}`,
  ``,
  `Section text:`,
  `"""`,
  chunkText,
  `"""`,
].join('\n')

const readProviderErrorMessage = async (response, config) => {
  let data
  try {
    data = await response.json()
  } catch {
    return ''
  }

  const message = cleanString(data?.error?.message)
  const apiKey = typeof config.apiKey === 'string' ? config.apiKey : ''
  return apiKey ? message.split(apiKey).join('[redacted]') : message
}

const callAIProvider = async ({ prompt, config, fetchImpl, timeoutMs }) => {
  const signal = AbortSignal.timeout(timeoutMs)

  let response
  try {
    if (config.provider === 'gemini') {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
        signal,
      })
    } else {
      response = await fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'You are an academic study assistant. Respond strictly with valid JSON.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal,
      })
    }
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new AISummaryError('AI summarization timed out. Please try again.', {
        statusCode: 504,
        code: 'AI_TIMEOUT',
      })
    }
    throw new AISummaryError('Could not reach the AI summarization service. Please try again.', {
      statusCode: 502,
      code: 'AI_NETWORK_ERROR',
    })
  }

  if (!response.ok) {
    const providerMessage = await readProviderErrorMessage(response, config)
    const details = providerMessage ? ` ${providerMessage}` : ''
    if (response.status === 401 || response.status === 403) {
      throw new AISummaryError(`AI provider rejected the configured API key.${details}`, {
        statusCode: 502,
        code: 'AI_AUTH_ERROR',
      })
    }
    if (response.status === 429) {
      throw new AISummaryError(
        `AI service rate limit reached. Please wait a moment and retry.${details}`,
        {
          statusCode: 503,
          code: 'AI_RATE_LIMITED',
        },
      )
    }
    if (response.status === 404) {
      const providerName = config.provider === 'gemini' ? 'Gemini' : 'AI'
      throw new AISummaryError(
        `${providerName} model "${config.model}" was not found or is unavailable.${details}`,
        { statusCode: 502, code: 'AI_MODEL_NOT_FOUND' },
      )
    }
    if (response.status >= 500) {
      throw new AISummaryError(
        `AI provider is temporarily unavailable (HTTP ${response.status}).${details}`,
        { statusCode: 503, code: 'AI_PROVIDER_UNAVAILABLE' },
      )
    }
    throw new AISummaryError(
      `AI provider request failed (HTTP ${response.status}).${details}`,
      { statusCode: 502, code: 'AI_PROVIDER_ERROR' },
    )
  }

  let data
  try {
    data = await response.json()
  } catch {
    throw new AISummaryError('AI provider returned a malformed response.', {
      statusCode: 502,
      code: 'AI_INVALID_RESPONSE',
    })
  }

  if (config.provider === 'gemini') {
    const text = data?.candidates?.[0]?.content?.parts
      ?.map((part) => part?.text || '')
      .join('')
      .trim()
    if (!text) {
      throw new AISummaryError('AI provider returned an empty response.', {
        statusCode: 502,
        code: 'AI_EMPTY_RESPONSE',
      })
    }
    return text
  }

  const text = data?.choices?.[0]?.message?.content?.trim()
  if (!text) {
    throw new AISummaryError('AI provider returned an empty response.', {
      statusCode: 502,
      code: 'AI_EMPTY_RESPONSE',
    })
  }
  return text
}

export const summarizeDocumentText = async (
  { text, fileName = 'Document', format = 'txt' },
  options = {},
) => {
  const normalizedText = String(text || '').trim()
  if (!normalizedText) {
    throw new AISummaryError('Cannot summarize an empty document.', {
      statusCode: 422,
      code: 'EMPTY_DOCUMENT',
    })
  }

  if (normalizedText.length > MAX_DOCUMENT_CHARS) {
    throw new AISummaryError(
      `Document text is too long (${normalizedText.length.toLocaleString()} characters; max ${MAX_DOCUMENT_CHARS.toLocaleString()}).`,
      { statusCode: 413, code: 'TEXT_TOO_LARGE' },
    )
  }

  const config = options.config || resolveAIConfig(options.env)
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const timeoutMs = options.timeoutMs || Number(process.env.AI_REQUEST_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  const chunkLimit = options.chunkLimit || CHUNK_CHAR_LIMIT
  const chunkOverlap = options.chunkOverlap ?? CHUNK_OVERLAP_CHARS

  const chunks = splitTextIntoChunks(normalizedText, chunkLimit, chunkOverlap)
  if (chunks.length > MAX_CHUNKS) {
    throw new AISummaryError(
      'This document is too long to summarize in a single pass. Please upload a shorter excerpt.',
      { statusCode: 413, code: 'TEXT_TOO_LARGE' },
    )
  }

  let summary
  if (chunks.length === 1) {
    const raw = await callAIProvider({
      prompt: buildFinalSummaryPrompt({ fileName, text: chunks[0], isChunkSynthesis: false }),
      config,
      fetchImpl,
      timeoutMs,
    })
    summary = parseAndValidateSummaryPayload(raw)
  } else {
    const chunkSummaries = []
    for (let index = 0; index < chunks.length; index += 1) {
      const chunkRaw = await callAIProvider({
        prompt: buildChunkPrompt({
          fileName,
          chunkText: chunks[index],
          chunkIndex: index,
          totalChunks: chunks.length,
        }),
        config,
        fetchImpl,
        timeoutMs,
      })
      chunkSummaries.push({
        part: index + 1,
        ...parseChunkPayload(chunkRaw),
      })
    }

    const combinedSectionsText = chunkSummaries
      .map((entry) => [
        `=== Section ${entry.part} ===`,
        entry.sectionSummary,
        entry.keyPoints.length ? `Key points:\n- ${entry.keyPoints.join('\n- ')}` : '',
        entry.importantTerms.length
          ? `Terms:\n${entry.importantTerms.map((t) => `- ${t.term}: ${t.definition}`).join('\n')}`
          : '',
      ].filter(Boolean).join('\n'))
      .join('\n\n')

    const finalRaw = await callAIProvider({
      prompt: buildFinalSummaryPrompt({
        fileName,
        text: combinedSectionsText,
        isChunkSynthesis: true,
      }),
      config,
      fetchImpl,
      timeoutMs,
    })
    summary = parseAndValidateSummaryPayload(finalRaw)
  }

  return {
    ...summary,
    meta: {
      provider: config.provider,
      model: config.model,
      format,
      chunksProcessed: chunks.length,
      characterCount: normalizedText.length,
      generatedAt: new Date().toISOString(),
    },
  }
}

export default {
  summarizeDocumentText,
  splitTextIntoChunks,
  parseAndValidateSummaryPayload,
  resolveAIConfig,
  AISummaryError,
}
