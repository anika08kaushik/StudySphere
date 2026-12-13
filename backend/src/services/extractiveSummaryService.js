// Stage A — fast extractive summarization.
//
// Pure-Node, no model inference: TF-IDF-style sentence ranking over the
// normalized document text, plus heuristic detection of headings, definitions,
// formulas, examples, and procedures. Runs in milliseconds even on large
// documents, so a useful summary is available before any local LLM work starts.

const STOPWORDS = new Set(
  (`a about above after again against all am an and any are aren't as at be because been before being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more most mustn't my myself no nor not of off on once only or other ought our ours ourselves out over own same shan't she she'd she'll she's should shouldn't so some such than that that's the their theirs them themselves then there there's these they they'd they'll they're they've this those through to too under until up very was wasn't we we'd we'll we're we've were weren't what what's when when's where where's which while who who's whom why why's will with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves also may might must shall will would per via etc within without among across toward towards upon onto among beside besides concerning regarding`).split(/\s+/),
)

const MAX_UNITS_SCORED = 4000
const MAX_DEFINITIONS = 20
const MAX_FORMULAS = 20
const MAX_EXAMPLES = 12
const MAX_TAKEAWAYS = 8
const MAX_SECTION_SUMMARIES = 15
const MAX_KEY_POINTS = 8
const MAX_KEY_CONCEPTS = 15
const MAX_MAIN_TOPICS = 12

// Bumped whenever the extractive output shape/quality changes so stale cached
// summaries are rebuilt instead of served forever.
export const EXTRACTIVE_SCHEMA_VERSION = 2

const UNIT_MIN_CHARS = 30
const UNIT_MAX_CHARS = 700

// Words that are technically content tokens but carry no topic information in
// study documents (navigation labels, exercise boilerplate, generic nouns).
// Used to filter topic/concept candidates — NOT added to STOPWORDS so phrases
// like "memory management" or "process scheduling" survive as bigrams.
const GENERIC_TERMS = new Set(
  (`process processes page pages note notes correct answer answers question questions section sections chapter chapters unit units lecture lectures class classes classroom classrooms student students teacher teachers mcq mcqs quiz quizzes exam exams examination examinations practice practices exercise exercises solution solutions solved topic topics concept concepts summary summaries overview introduction conclusion part parts figure figures table tables diagram diagrams important key main general study studies material materials content contents document documents file files name names date nos set sets given following above below page no include includes including included example examples consider considers considered time times state states system systems type types value values number numbers way ways case cases point points line lines form forms use used using uses make makes take takes give gives get gets based known called memory cpu requires require required condition conditions program programs operating waiting hold holds wait`.split(/\s+/)),
)

const tokenize = (text) =>
  String(text || '')
    .toLowerCase()
    .match(/[a-z][a-z0-9''_+.-]{2,}/g) || []

const contentTokens = (text) => {
  const seen = new Set()
  const tokens = []
  for (const token of tokenize(text)) {
    const cleaned = token.replace(/^[.'-]+|[.'-]+$/g, '')
    if (cleaned.length < 3 || STOPWORDS.has(cleaned) || /^\d+$/.test(cleaned)) continue
    if (!seen.has(cleaned)) {
      seen.add(cleaned)
      tokens.push(cleaned)
    }
  }
  return tokens
}

// Token stream for phrase extraction. `null` marks a boundary (punctuation or
// stopword) so bigrams only form between tokens that were genuinely adjacent —
// "hold and wait" never yields the bogus phrase "hold wait".
const contentTokenSeq = (text) => {
  const out = []
  const segments = String(text || '').split(/[,;:!?()\[\]{}"“”]/)
  segments.forEach((segment, index) => {
    if (index > 0) out.push(null)
    for (const token of tokenize(segment)) {
      const cleaned = token.replace(/^[.'-]+|[.'-]+$/g, '')
      out.push(
        cleaned.length >= 3 && !STOPWORDS.has(cleaned) && !/^\d+$/.test(cleaned)
          ? cleaned
          : null,
      )
    }
  })
  return out
}

// PDF/text extraction can leave HTML fragments (<b>, </i>, &nbsp;) behind.
// Decode entities first, then strip tag-like markup so "&lt;b&gt;" cannot
// survive as a literal tag after decoding.
const HTML_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  '#34': '"',
  '#160': ' ',
}
const cleanSourceText = (text) =>
  String(text || '')
    .replace(/&(#?\w+);/g, (match, entity) => HTML_ENTITIES[entity.toLowerCase()] ?? match)
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/[ \t]+/g, ' ')

const cleanHeadingText = (line) =>
  String(line || '')
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\s*\d{1,2}[\.\)]\s+/, '')
    .replace(/^[A-Z]\.\s+/, '')
    .replace(/\s+/g, ' ')
    .replace(/:+$/, '')
    .trim()

const isMarkdownHeading = (line) => /^\s{0,3}#{1,6}\s+\S/.test(line)

const isNumberedHeading = (line) =>
  /^\s*(?:\d{1,2}[\.\)]\s+\S|(?:chapter|section|unit|module|part|lesson|topic|lecture|week|day|chapter\s+\d+|unit\s+\d+)\b[\s.:#\-–—]*\S)/i.test(line)

const isAllCapsHeading = (line) => {
  const trimmed = line.trim()
  if (trimmed.length < 4 || trimmed.length > 90) return false
  if (/[.!?]$/.test(trimmed)) return false
  const letters = trimmed.replace(/[^A-Za-z]/g, '')
  if (letters.length < 4) return false
  const upper = (trimmed.match(/[A-Z]/g) || []).length
  return upper / letters.length > 0.7
}

const isTitleCaseHeading = (line) => {
  const trimmed = line.trim()
  if (trimmed.length < 5 || trimmed.length > 90) return false
  if (/[.!?;,]$/.test(trimmed) && !/:$/.test(trimmed)) return false
  if (/\d{4}\s*[-–—/]\s*\d/.test(trimmed)) return false
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 10) return false
  const capitalized = words.filter((w) => /^[A-Z0-9(]/.test(w)).length
  return capitalized / words.length >= 0.7 && /[a-z]/.test(trimmed)
}

const isHeadingLine = (line, nextLine) => {
  if (!line || !line.trim()) return false
  if (isMarkdownHeading(line) || isNumberedHeading(line) || isAllCapsHeading(line)) return true
  // A short title-like line followed by a blank line is very likely a heading.
  if (nextLine !== undefined && nextLine.trim() === '' && isTitleCaseHeading(line)) return true
  return false
}

// Lines repeated verbatim across many pages are usually running headers/footers.
const stripRepeatedLines = (lines, pageCount) => {
  const counts = new Map()
  for (const line of lines) {
    const key = line.trim().toLowerCase()
    if (!key || key.length > 120) continue
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const threshold = pageCount && pageCount > 3 ? Math.max(4, Math.ceil(pageCount * 0.3)) : 8
  return lines.filter((line) => {
    const key = line.trim().toLowerCase()
    return !(key && key.length <= 120 && (counts.get(key) || 0) >= threshold)
  })
}

const DEFINITION_PATTERNS = [
  // "Term — definition", "Term: definition", "Term - definition" at line level.
  /^\s*(?:[-*•]\s*)?(?:\*\*)?([A-Z][\w''()\/+.@-]*(?:\s+(?:[a-z]{1,4}|of|the|and|for|in|on|to|a|an|&|vs\.?)\s+|\s+)[\w''()\/+.@-]+(?:\s+[\w''()\/+.@-]+){0,5}?)(?:\*\*)?\s*[:：–—]\s+(\S[^\n]{9,400})\s*$/,
  // "Term is/are/refers to/means ..." sentence pattern. Allows a leading
  // article ("a mutex is ...") and lowercase term starts.
  /\b(?:(?:a|an|the)\s+)?([A-Za-z][\w''()\/+.@-]*(?:\s+[A-Za-z][\w''()\/+.@-]*){0,4})\s+(?:is defined as|are defined as|refers to|is a|is an|is the|are the|means|denotes|describes|can be defined as|is commonly defined as)\s+([^.\n]{15,350})/i,
]

const FORMULA_PATTERN = /[=≈≠≤≥∑∏∫√±×÷^{}]|\\(?:frac|sum|int|prod|sqrt|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|sigma|pi|infty|leq|geq|times|div)/
const FORMULA_IDENTIFIER = /[A-Za-z\u0370-\u03ff]/

const EXAMPLE_PATTERN = /\b(?:for example|e\.g\.|for instance|such as|consider (?:the|an|a)|step\s*\d|procedure\s*:|algorithm\s*:|example\s*:|instance\s*:)/i
const TAKEAWAY_PATTERN = /\b(?:therefore|thus|in conclusion|in summary|to summarize|hence|consequently|as a result|key takeaway|remember that|overall)\b/i

const isFormulaLike = (unit) => {
  const trimmed = unit.trim()
  if (trimmed.length < 4 || trimmed.length > 300) return false
  // Prose sentences that merely contain "=" are explanations, not formulas.
  if (trimmed.split(/\s+/).length > 25) return false
  if (!FORMULA_PATTERN.test(trimmed)) return false
  if (!FORMULA_IDENTIFIER.test(trimmed)) return false
  // Require either '=' or a LaTeX-style command or a math symbol beyond plain text.
  return /[=:≈≠≤≥∑∫√±×÷^{}]/.test(trimmed) || /\\[a-z]+/i.test(trimmed)
}

const splitIntoUnits = (sectionText) => {
  const paragraphs = String(sectionText || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)

  const units = []
  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n').map((l) => l.trim()).filter(Boolean)
    const isListBlock = lines.every((l) => /^[-*•]\s+|^\d+[\.\)]\s+/.test(l))
    if (isListBlock && lines.length > 1) {
      for (const line of lines) units.push(line)
      continue
    }
    // Keep short standalone lines (list items, labels, formulas) intact.
    if (lines.length === 1 && lines[0].length <= UNIT_MAX_CHARS && /^[-*•]\s+|^\d+[\.\)]\s+/.test(lines[0])) {
      units.push(lines[0])
      continue
    }
    const joined = lines.join(' ')
    const sentences = joined.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [joined]
    for (const sentence of sentences) {
      const trimmed = sentence.trim()
      if (trimmed) units.push(trimmed)
    }
  }
  return units.filter((u) => u.length >= UNIT_MIN_CHARS && u.length <= UNIT_MAX_CHARS * 2)
}

const scoreUnits = (sections) => {
  // Flatten units with section references, then compute document frequency.
  const flat = []
  sections.forEach((section, sectionIndex) => {
    section.units.forEach((unit, unitIndex) => {
      flat.push({ sectionIndex, unitIndex, text: unit })
    })
  })

  const documentFrequency = new Map()
  const unitTokens = flat.map(({ text }) => {
    const tokens = contentTokens(text)
    for (const token of new Set(tokens)) {
      documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1)
    }
    return tokens
  })
  const unitSeqs = flat.map(({ text }) => contentTokenSeq(text))

  const totalUnits = Math.max(flat.length, 1)
  const scored = flat.map((entry, i) => {
    const tokens = unitTokens[i]
    if (!tokens.length) return { ...entry, score: 0 }

    const termFreq = new Map()
    for (const token of tokens) termFreq.set(token, (termFreq.get(token) || 0) + 1)

    let weight = 0
    for (const [token, tf] of termFreq) {
      const df = documentFrequency.get(token) || 1
      const idf = Math.log(1 + totalUnits / df)
      // Boilerplate vocabulary still counts, but weakly.
      const genericFactor = GENERIC_TERMS.has(token) ? 0.3 : 1
      weight += (1 + Math.log(tf)) * idf * genericFactor
    }
    // Normalize by length so long sentences are not unfairly favored.
    const lengthNorm = Math.sqrt(Math.max(entry.text.length, 1) / 120)
    let score = weight / lengthNorm

    if (entry.unitIndex === 0) score += score * 0.15 // section lead bonus
    if (/\d/.test(entry.text)) score *= 1.08
    if (DEFINITION_PATTERNS.some((p) => p.test(entry.text))) score *= 1.15
    if (isFormulaLike(entry.text)) score *= 1.2
    return { ...entry, score, tokens: [...termFreq.keys()], tokenSeq: unitSeqs[i] }
  })

  return scored.sort((a, b) => b.score - a.score)
}

const dedupeUnits = (units) => {
  const seen = new Set()
  const result = []
  for (const unit of units) {
    const key = unit.text.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(unit)
  }
  return result
}

const extractDefinitions = (units) => {
  const definitions = []
  const seenTerms = new Set()

  const sentences = (Array.isArray(units) ? units : [units])
    .flatMap((unit) => String(unit).split(/(?<=[.!?])\s+/))
  const corpus = sentences.join('\n').toLowerCase()
  const termFrequency = (term) => corpus.split(term).length - 1
  for (const sentence of sentences) {
    const line = sentence.trim()
    if (!line) continue
    for (const pattern of DEFINITION_PATTERNS) {
      const match = line.trim().match(pattern)
      if (!match) continue
      const term = match[1].replace(/\s+/g, ' ').trim().replace(/^[*_'"(]+|[*_'")]+$/g, '')
      const definition = match[2].replace(/\s+/g, ' ').trim().slice(0, 400)
      const key = term.toLowerCase()
      if (term.length < 3 || term.length > 80 || definition.length < 10) continue
      if (STOPWORDS.has(key) || seenTerms.has(key)) continue
      // Reject boilerplate "definitions" like "Correct answer: ..." or
      // enumerations like "Step 2: ..." whose term carries no meaning.
      if (/^(?:step|q|question|exercise|problem|mcq|part)\s*[\d.:-]*$/i.test(term)) continue
      const termWords = key.split(/\s+/).filter(Boolean)
      const allGeneric = termWords.length > 0 && termWords.every((w) => GENERIC_TERMS.has(w) || STOPWORDS.has(w))
      if (allGeneric) {
        // A lone generic word is never a definition term. A multiword phrase
        // made of generic words ("operating system", "file system") is only
        // acceptable when it recurs as a real domain term in the document.
        if (termWords.length === 1) continue
        if (termFrequency(key) < 3) continue
      }
      seenTerms.add(key)
      definitions.push({ term, definition })
      break
    }
    if (definitions.length >= MAX_DEFINITIONS) return definitions
  }
  return definitions
}

const extractFormulas = (units) => {
  const formulas = []
  const seen = new Set()
  const candidates = [...units].sort((a, b) => a.text.length - b.text.length)
  for (const unit of candidates) {
    if (!isFormulaLike(unit.text)) continue
    const cleaned = unit.text.trim().replace(/\s+/g, ' ').slice(0, 300)
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    formulas.push(cleaned)
    if (formulas.length >= MAX_FORMULAS) break
  }
  return formulas
}

const extractExamples = (units) => {
  const examples = []
  const seen = new Set()
  for (const unit of units) {
    if (!EXAMPLE_PATTERN.test(unit.text)) continue
    const cleaned = unit.text.trim().replace(/\s+/g, ' ').slice(0, 400)
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    examples.push(cleaned)
    if (examples.length >= MAX_EXAMPLES) break
  }
  return examples
}

const extractTakeaways = (scoredUnits, lastSectionIndex) => {
  const takeaways = []
  const seen = new Set()
  const push = (unit) => {
    const key = unit.text.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!key || seen.has(key)) return
    seen.add(key)
    takeaways.push(unit.text.trim().replace(/\s+/g, ' ').slice(0, 400))
  }

  // Conclusion-flavored sentences anywhere in the document.
  for (const unit of scoredUnits) {
    if (takeaways.length >= MAX_TAKEAWAYS) break
    if (TAKEAWAY_PATTERN.test(unit.text)) push(unit)
  }
  // Then the strongest remaining sentences from the final section.
  for (const unit of scoredUnits) {
    if (takeaways.length >= MAX_TAKEAWAYS) break
    if (unit.sectionIndex === lastSectionIndex) push(unit)
  }
  // Finally the best overall sentences not already used.
  for (const unit of scoredUnits) {
    if (takeaways.length >= MAX_TAKEAWAYS) break
    push(unit)
  }
  return takeaways
}

const topTerms = (scoredUnits, limit) => {
  const termScores = new Map()
  const phraseScores = new Map()
  for (const unit of scoredUnits) {
    const weight = unit.score || 0
    for (const token of unit.tokens || []) {
      if (GENERIC_TERMS.has(token)) continue
      termScores.set(token, (termScores.get(token) || 0) + weight)
    }
    // Adjacent content tokens form candidate multiword technical phrases.
    const seq = unit.tokenSeq || []
    for (let i = 0; i + 1 < seq.length; i += 1) {
      const a = seq[i]
      const b = seq[i + 1]
      if (!a || !b) continue
      const aGeneric = GENERIC_TERMS.has(a)
      const bGeneric = GENERIC_TERMS.has(b)
      const key = `${a} ${b}`
      const entry = phraseScores.get(key) || { score: 0, count: 0, bothGeneric: aGeneric && bGeneric }
      entry.count += 1
      // Fully specific phrases rank highest; mixed phrases still useful;
      // both-generic pairs (e.g. "process management") need repeated evidence.
      entry.score += weight * (!aGeneric && !bGeneric ? 1.6 : aGeneric || bGeneric ? 1.1 : 0.9)
      phraseScores.set(key, entry)
    }
  }

  const candidates = [
    ...[...phraseScores.entries()]
      .filter(([, entry]) => !entry.bothGeneric || entry.count >= 3)
      .map(([term, entry]) => ({ term, score: entry.score })),
    ...[...termScores.entries()].map(([term, score]) => ({ term, score: score * 0.8 })),
  ].sort((a, b) => b.score - a.score)

  // Prefer phrases over their constituent words: once a token appears in a
  // selected phrase, the bare unigram is skipped so topics stay meaningful.
  const result = []
  const usedTokens = new Set()
  for (const candidate of candidates) {
    if (result.length >= limit) break
    const parts = candidate.term.split(' ')
    if (parts.length === 1) {
      if (usedTokens.has(parts[0])) continue
    } else if (parts.every((part) => usedTokens.has(part))) {
      continue
    }
    result.push(candidate.term)
    for (const part of parts) usedTokens.add(part)
  }
  return result
}

const toTitleCase = (term) =>
  term
    .split(/([\s\-_/+.]+)/)
    .map((part) => (/^[a-z]/.test(part) && part.length > 1 ? part[0].toUpperCase() + part.slice(1) : part))
    .join('')

// Joins scored units into readable prose: ensures terminal punctuation and
// respects a character budget so a section summary stays coherent.
const joinSentences = (units, maxChars) => {
  const parts = []
  let length = 0
  for (const unit of units) {
    let sentence = String(unit?.text || unit || '').trim().replace(/\s+/g, ' ')
    if (!sentence) continue
    if (!/[.!?…"')\]]$/.test(sentence)) sentence += '.'
    if (length + sentence.length + 1 > maxChars) break
    parts.push(sentence)
    length += sentence.length + 1
  }
  return parts.join(' ')
}

const isListLikeUnit = (text) => /^\s*(?:[-*•]|\d+[.)])\s/.test(text)

// Overview is composed from the document's structure (topics + section
// headings) plus one representative prose sentence — never a concatenation of
// unrelated top-scoring fragments like formulas and labels.
const buildDocumentOverview = ({ mainTopics, sectionHeadings, sectionCount, scoredUnits }) => {
  const sentences = []
  const topics = (mainTopics || []).filter(Boolean)
  if (topics.length) {
    const shown = topics.slice(0, 4)
    sentences.push(
      `This document covers ${shown.join(', ')}${topics.length > shown.length ? ', and related subjects' : ''}.`,
    )
  }
  const named = (sectionHeadings || []).filter((h) => h && h !== 'Introduction').slice(0, 3)
  if (named.length >= 2) {
    sentences.push(`It is organized into ${sectionCount} sections, including ${named.join(', ')}.`)
  } else if (sectionCount > 1) {
    sentences.push(`It is organized into ${sectionCount} sections.`)
  }
  const representative = (scoredUnits || []).find(
    (unit) =>
      !isFormulaLike(unit.text) &&
      !isListLikeUnit(unit.text) &&
      unit.text.length >= 60 &&
      unit.text.length <= 340 &&
      /[a-z]/.test(unit.text),
  )
  if (representative) {
    sentences.push(representative.text.trim().replace(/\s+/g, ' '))
  }
  return sentences.join(' ').slice(0, 1200)
}

/**
 * Converts canonical study-summary fields into the full response object shared
 * by the extractive and AI-enhanced stages (new sections + legacy fields that
 * older clients and tests rely on).
 */
export const toStudySummary = (fields = {}, meta = {}) => {
  const documentOverview = String(fields.documentOverview || '').trim()
  const mainTopics = Array.isArray(fields.mainTopics) ? fields.mainTopics.filter(Boolean) : []
  const sectionSummaries = Array.isArray(fields.sectionSummaries) ? fields.sectionSummaries : []
  const definitions = Array.isArray(fields.definitions) ? fields.definitions : []
  const formulas = Array.isArray(fields.formulas) ? fields.formulas.filter(Boolean) : []
  const keyConcepts = Array.isArray(fields.keyConcepts) ? fields.keyConcepts.filter(Boolean) : []
  const examples = Array.isArray(fields.examples) ? fields.examples.filter(Boolean) : []
  const takeaways = Array.isArray(fields.takeaways) ? fields.takeaways.filter(Boolean) : []

  const keyPoints = (takeaways.length ? takeaways : sectionSummaries.map((s) => s.summary)).slice(0, MAX_KEY_POINTS)
  const objective = mainTopics.length
    ? `This document focuses on ${mainTopics.slice(0, 3).join(', ')}.`
    : documentOverview.slice(0, 200)

  return {
    documentOverview,
    mainTopics,
    sectionSummaries,
    definitions,
    formulas,
    keyConcepts,
    examples,
    takeaways,
    // Legacy shape kept for existing clients/tests.
    overview: {
      summary: documentOverview,
      objective,
      coreConcepts: keyConcepts.slice(0, 6),
    },
    keyPoints,
    importantTerms: definitions,
    conclusion: {
      takeaway: takeaways[0] || keyPoints[0] || documentOverview.slice(0, 300),
      significance: takeaways[1] || takeaways[0] || '',
    },
    meta,
  }
}

export const buildExtractiveSummary = ({ text, fileName = 'Document', format = 'txt', pageCount = null } = {}) => {
  const normalized = cleanSourceText(text).replace(/\s+$/g, '')
  const startedAt = Date.now()

  const rawLines = normalized.split('\n')
  const lines = stripRepeatedLines(rawLines, pageCount || null)

  // --- Segment into sections -------------------------------------------------
  const sections = []
  let current = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const nextLine = lines[i + 1]
    if (isHeadingLine(line, nextLine)) {
      current = { heading: cleanHeadingText(line) || `Section ${sections.length + 1}`, lines: [] }
      sections.push(current)
      continue
    }
    if (!current) {
      current = { heading: sections.length === 0 ? 'Introduction' : `Section ${sections.length + 1}`, lines: [] }
      sections.push(current)
    }
    if (line.trim()) current.lines.push(line)
  }

  const preparedSections = sections
    .map((section) => ({
      heading: section.heading,
      units: splitIntoUnits(section.lines.join('\n')),
    }))
    .filter((section) => section.units.length > 0)

  const allUnits = preparedSections.flatMap((section) => section.units)
  const allUnitEntries = allUnits.map((text) => ({ text }))
  const scoredUnits = scoreUnits(preparedSections).slice(0, MAX_UNITS_SCORED)

  // --- Assemble canonical fields ---------------------------------------------
  const dedupedScored = dedupeUnits(scoredUnits)
  const keyPoints = dedupedScored.slice(0, MAX_KEY_POINTS).map((u) => u.text)

  // Section-wise summaries: up to five top-ranked sentences from within each
  // section only, joined into readable prose — topics never bleed across
  // section boundaries.
  const sectionSummaries = preparedSections
    .slice(0, MAX_SECTION_SUMMARIES)
    .map((section, index) => {
      const sectionScored = dedupeUnits(scoredUnits.filter((u) => u.sectionIndex === index))
      const best = sectionScored.slice(0, 5)
      const fallbackEntries = section.units.slice(0, 5).map((unitText) => ({ text: unitText }))
      const summary = joinSentences(best.length ? best : fallbackEntries, 1200)
      return { heading: section.heading, summary }
    })
    .filter((entry) => entry.summary.length > 0)

  const definitions = extractDefinitions(allUnits)
  const formulas = extractFormulas(allUnitEntries)
  const examples = extractExamples(allUnitEntries)
  const takeaways = extractTakeaways(scoredUnits, preparedSections.length - 1)
  const concepts = topTerms(scoredUnits, MAX_KEY_CONCEPTS).map(toTitleCase)

  const headings = preparedSections
    .map((section) => section.heading)
    .filter((heading) => heading && heading !== 'Introduction')
    .slice(0, MAX_MAIN_TOPICS)
  const mainTopics = headings.length >= 2 ? headings : concepts.slice(0, MAX_MAIN_TOPICS)
  const sectionHeadings = preparedSections.map((section) => section.heading)

  const insufficientText = allUnits.length < 3 || normalized.length < 200
  const documentOverview = insufficientText
    ? normalized.slice(0, 500)
    : buildDocumentOverview({
        mainTopics,
        sectionHeadings,
        sectionCount: preparedSections.length,
        scoredUnits: dedupedScored,
      })

  const summary = toStudySummary(
    {
      documentOverview,
      mainTopics,
      sectionSummaries,
      definitions,
      formulas,
      keyConcepts: concepts,
      examples,
      takeaways,
    },
    {
      stage: 'extractive',
      method: 'tfidf-extractive',
      format,
      fileName,
      characterCount: normalized.length,
      sectionCount: preparedSections.length,
      sentenceCount: allUnits.length,
      insufficientText,
      extractiveSchema: EXTRACTIVE_SCHEMA_VERSION,
      timings: {
        extractiveMs: Date.now() - startedAt,
      },
    },
  )

  return summary
}

export default {
  buildExtractiveSummary,
  toStudySummary,
}
