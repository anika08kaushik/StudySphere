import { useCallback, useEffect, useRef, useState } from 'react'
import fileService from '../../services/fileService'
import CollaborativeDocumentEditor from '../../components/CollaborativeDocumentEditor'

const SUMMARIZABLE_EXTENSIONS = /\.(pdf|docx|txt|md|markdown)$/i
const SUMMARIZABLE_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
])

const isEditableTextResource = (file) =>
  /\.(md|markdown|txt)$/i.test(file?.originalName || file?.name || '') ||
  ['text/markdown', 'text/x-markdown'].includes(file?.mimeType)

const isSummarizableResource = (file) => {
  const name = file?.originalName || file?.name || ''
  const mimeType = String(file?.mimeType || '').toLowerCase().split(';')[0].trim()
  return SUMMARIZABLE_MIME_TYPES.has(mimeType) || SUMMARIZABLE_EXTENSIONS.test(name)
}

const isTextPreviewable = (file) =>
  /\.(txt|md|markdown)$/i.test(file?.originalName || file?.name || '') ||
  ['text/plain', 'text/markdown', 'text/x-markdown'].includes(file?.mimeType)

const getInitialSummary = (file) => {
  const version = file?.version || 1
  if (file?.aiSummary && file?.aiSummaryVersion === version) {
    return { ...stripHtmlArtifacts(file.aiSummary), cached: true, version }
  }
  return null
}

// Older cached summaries (pre-cleanup) can contain literal markup like <b>.
// Strip tag-like fragments defensively before rendering — JSX escaping already
// prevents injection, this just removes the visible artifacts.
const stripHtmlArtifacts = (value) => {
  if (typeof value === 'string') {
    return value.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/[ \t]{2,}/g, ' ')
  }
  if (Array.isArray(value)) return value.map(stripHtmlArtifacts)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, stripHtmlArtifacts(entry)]),
    )
  }
  return value
}

// Enhancement is best-effort polish on top of the fast summary — its errors
// should explain that the readable summary remains available.
const describeEnhancementError = (message) => {
  const text = String(message || '')
  if (/timed?\s*out|timeout/i.test(text)) {
    return 'The The AI summary took too long on this device. The fast summary above stays available — you can retry later.'
  }
  return text || 'AI summary failed. The fast summary above is still available.'
}

const parseAxiosErrorMessage = async (error, fallbackMessage) => {
  const responseData = error?.response?.data
  if (responseData && typeof responseData.text === 'function') {
    try {
      const text = await responseData.text()
      const parsed = JSON.parse(text)
      return parsed.message || text || fallbackMessage
    } catch {
      return fallbackMessage
    }
  }
  return responseData?.message || error?.message || fallbackMessage
}

export default function DocumentViewer({
  file,
  groupId: groupIdProp,
  initialTab = 'preview',
  onClose,
  onSummaryUpdated,
  onFileChanged,
}) {
  const groupId = groupIdProp || (typeof file?.groupId === 'object' ? file.groupId?._id : file?.groupId)
  const fileId = file?._id
  const fileVersion = file?.version || 1
  const textPreviewable = isTextPreviewable(file)

  const [activeTab, setActiveTab] = useState(initialTab)
  const [previewReloadKey, setPreviewReloadKey] = useState(0)
  const [previewState, setPreviewState] = useState({
    key: '',
    url: '',
    text: '',
    error: '',
  })

  const [generatedSummaryState, setGeneratedSummaryState] = useState(null)
  const [summaryJobKind, setSummaryJobKind] = useState(null) // null | 'initial' | 'enhancement'
  const [summaryProgress, setSummaryProgress] = useState(null)
  const [summaryError, setSummaryError] = useState('')
  const [enhancementError, setEnhancementError] = useState('')
  const summaryRequestInFlight = useRef(false)
  const canSummarizeFile = Boolean(file) && isSummarizableResource(file)

  const currentPreviewKey = fileId && groupId ? `${fileId}:${groupId}:${previewReloadKey}` : ''
  const previewLoading = Boolean(currentPreviewKey) && previewState.key !== currentPreviewKey
  const previewUrl = previewState.key === currentPreviewKey ? previewState.url : ''
  const previewText = previewState.key === currentPreviewKey ? previewState.text : ''
  const previewError = previewState.key === currentPreviewKey ? previewState.error : ''

  const summary =
    generatedSummaryState &&
    generatedSummaryState.fileId === fileId &&
    generatedSummaryState.version === fileVersion
      ? generatedSummaryState.data
      : getInitialSummary(file)

  useEffect(() => {
    if (!currentPreviewKey) return undefined

    let cancelled = false
    let objectUrl = ''

    fileService.getFileMeta(fileId, groupId)
      .then(async (response) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(response.data)
        let text = ''
        if (textPreviewable && typeof response.data?.text === 'function') {
          text = await response.data.text()
        }
        if (!cancelled) {
          setPreviewState({ key: currentPreviewKey, url: objectUrl, text, error: '' })
        }
      })
      .catch(async (error) => {
        if (!cancelled) {
          const message = await parseAxiosErrorMessage(error, 'Failed to load preview')
          setPreviewState({ key: currentPreviewKey, url: '', text: '', error: message })
        }
      })

    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [currentPreviewKey, fileId, groupId, textPreviewable])

  const handleDownload = async () => {
    try {
      const response = await fileService.downloadFile(fileId, groupId)
      const downloadUrl = URL.createObjectURL(response.data)
      const link = document.createElement('a')
      link.href = downloadUrl
      link.download = file.originalName || file.name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000)
    } catch (error) {
      const message = await parseAxiosErrorMessage(error, 'Failed to download resource')
      setPreviewState((prev) => ({ ...prev, error: message }))
    }
  }

  const applySummary = useCallback((nextSummary) => {
    if (
      !nextSummary?.overview?.summary ||
      !Array.isArray(nextSummary.keyPoints) ||
      !Array.isArray(nextSummary.importantTerms) ||
      !nextSummary?.conclusion?.takeaway
    ) {
      throw new Error('The summary response was invalid.')
    }

    setGeneratedSummaryState({
      fileId,
      version: nextSummary?.meta?.version ?? fileVersion,
      data: stripHtmlArtifacts(nextSummary),
    })
    if (onSummaryUpdated) {
      onSummaryUpdated(fileId, nextSummary)
    }
  }, [fileId, fileVersion, onSummaryUpdated])

  const summaryAvailableRef = useRef(false)
  const fileRef = useRef(file)
  const generatedSummaryStateRef = useRef(generatedSummaryState)
  useEffect(() => {
    summaryAvailableRef.current = Boolean(summary)
    fileRef.current = file
    generatedSummaryStateRef.current = generatedSummaryState
  }, [summary, file, generatedSummaryState])

  // Resume tracking when the viewer mounts while a summary job is already running
  // (e.g. the page was reloaded mid-generation or another member started it).
  useEffect(() => {
    if (!fileId || !groupId || !canSummarizeFile) return undefined

    let cancelled = false
    fileService.getSummaryStatus(fileId, groupId)
      .then((response) => {
        const data = response.data?.data
        if (cancelled || data?.status !== 'running') return
        setSummaryProgress(data.progress || null)
        // A persisted summary means the running job is the AI summary stage.
        const currentFile = fileRef.current
        const currentState = generatedSummaryStateRef.current
        const hasSummary = Boolean(
          getInitialSummary(currentFile) ||
            (currentState?.fileId === fileId && currentState?.version === fileVersion),
        )
        setSummaryJobKind(hasSummary ? 'enhancement' : 'initial')
      })
      .catch(() => {
        // Status check is best-effort; the summarize button still works without it.
      })

    return () => {
      cancelled = true
    }
  }, [fileId, groupId, canSummarizeFile, fileVersion])

  useEffect(() => {
    if (!summaryJobKind || !fileId || !groupId) return undefined

    let cancelled = false
    let finishing = false

    const finishFromCache = async () => {
      // The job finished (this request may have received a 202, or the page was
      // reloaded): read the persisted summary from the group file list instead of
      // submitting another summarize POST.
      const response = await fileService.getFiles(groupId)
      const updated = (response.data?.data || []).find(
        (entry) => String(entry._id) === String(fileId),
      )
      const cachedSummary = updated?.aiSummary
      if (cachedSummary && updated.aiSummaryVersion === (updated.version || 1)) {
        try {
          applySummary({ ...cachedSummary, cached: true, version: updated.version || 1 })
          return true
        } catch {
          return false
        }
      }
      return false
    }

    const pollStatus = async () => {
      try {
        const response = await fileService.getSummaryStatus(fileId, groupId)
        const data = response.data?.data
        if (cancelled || !data || finishing) return
        if (data.status === 'running') {
          if (data.progress) setSummaryProgress(data.progress)
          return
        }
        if (data.status === 'completed') {
          finishing = true
          const loaded = await finishFromCache()
          if (cancelled) return
          if (!loaded) {
            setSummaryError('Summary finished but could not be loaded. Please reopen the document.')
          }
          setEnhancementError('')
          setSummaryJobKind(null)
          return
        }
        if (data.status === 'failed') {
          finishing = true
          const message = data.error || 'Summary generation failed. Please try again.'
          if (summaryAvailableRef.current) {
            // The fast summary is already on screen; only the AI summary failed.
            setEnhancementError(describeEnhancementError(message))
          } else {
            setSummaryError(message)
          }
          setSummaryJobKind(null)
          return
        }
        if (data.status === 'idle' && summaryJobKind === 'enhancement') {
          // The AI summary job is gone without a terminal state (e.g. server
          // restart). Try to pick up whatever summary was persisted, then stop.
          finishing = true
          await finishFromCache()
          if (!cancelled) setSummaryJobKind(null)
        }
        // 'idle' during the initial job just means the lock is not visible yet;
        // keep polling.
      } catch {
        // Ignore transient polling failures; the main request reports final errors.
      }
    }

    const initialTimer = window.setTimeout(pollStatus, 500)
    const intervalId = window.setInterval(pollStatus, 2000)

    return () => {
      cancelled = true
      window.clearTimeout(initialTimer)
      window.clearInterval(intervalId)
    }
  }, [summaryJobKind, fileId, groupId, applySummary])

  const handleGenerateSummary = useCallback(async ({ forceRegenerate = false } = {}) => {
    if (!fileId || !groupId || summaryRequestInFlight.current) return
    summaryRequestInFlight.current = true
    const hadSummary = summaryAvailableRef.current
    let keepPolling = false
    setSummaryJobKind(hadSummary ? 'enhancement' : 'initial')
    setSummaryProgress({ stage: 'extracting', message: 'Extracting document…' })
    setSummaryError('')
    setEnhancementError('')
    try {
      const response = await fileService.summarizeFile(fileId, groupId, { forceRegenerate })
      if (response.status === 202 || response.data?.code === 'SUMMARY_IN_PROGRESS') {
        // Another request already owns this file/version job; keep polling status.
        keepPolling = true
        if (response.data?.data?.progress) {
          setSummaryProgress(response.data.data.progress)
        }
        return
      }
      const nextSummary = response.data?.data ?? null
      if (nextSummary === null) return
      applySummary(nextSummary)
      // meta.stage 'extractive' means the fast summary is ready and the AI
      // the AI summary is still running in the background under the same job.
      keepPolling = nextSummary?.meta?.stage === 'extractive'
      if (!keepPolling) {
        setSummaryJobKind(null)
      } else {
        setSummaryJobKind('enhancement')
      }
    } catch (error) {
      const message = await parseAxiosErrorMessage(
        error,
        'Unable to generate an AI summary for this document right now.',
      )
      if (summaryAvailableRef.current) {
        setEnhancementError(describeEnhancementError(message))
      } else {
        setSummaryError(message)
      }
      setSummaryJobKind(null)
    } finally {
      summaryRequestInFlight.current = false
      if (!keepPolling) {
        setSummaryJobKind(null)
      }
    }
  }, [fileId, groupId, applySummary])

  if (!file) return null

  const isPdf = file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.originalName || file.name || '')
  const isImage = file.mimeType?.startsWith('image/')
  const canEdit = isEditableTextResource(file)
  const canSummarize = isSummarizableResource(file)

  return (
    <div className="space-y-4">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E8E0F2]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-xl shrink-0">{isPdf ? '📄' : canEdit ? '📝' : '📁'}</span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[#493A63] truncate">{file.name}</h2>
            <p className="text-[11px] text-[#776B88]">
              {typeof file.size === 'number' ? `${(file.size / 1024).toFixed(1)} KB` : ''}
              {file.version ? ` • v${file.version}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div role="tablist" aria-label="Document view modes" className="inline-flex rounded-xl bg-[#F8F5FF] p-1 border border-[#E8E0F2]">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'preview'}
              onClick={() => setActiveTab('preview')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'preview'
                  ? 'bg-[#9B7EDB] text-white shadow-xs'
                  : 'text-[#493A63] hover:bg-[#E9DFFF]'
              }`}
            >
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'summary'}
              onClick={() => setActiveTab('summary')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                activeTab === 'summary'
                  ? 'bg-[#9B7EDB] text-white shadow-xs'
                  : 'text-[#493A63] hover:bg-[#E9DFFF]'
              }`}
            >
              <span>✨</span>
              <span>AI Summary</span>
            </button>
            {canEdit && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'edit'}
                onClick={() => setActiveTab('edit')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'edit'
                    ? 'bg-[#9B7EDB] text-white shadow-xs'
                    : 'text-[#493A63] hover:bg-[#E9DFFF]'
                }`}
              >
                Edit
              </button>
            )}
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="p-2 rounded-xl text-[#776B88] hover:text-[#493A63] hover:bg-[#F8F5FF] font-bold text-xs"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* PREVIEW TAB */}
      {activeTab === 'preview' && (
        <div className="space-y-4">
          <div className="p-4 sm:p-6 text-center space-y-3 bg-[#F8F5FF] rounded-2xl border border-[#E8E0F2]">
            {previewLoading && (
              <p className="py-12 text-xs text-[#776B88] font-semibold">Retrieving resource...</p>
            )}
            {!previewLoading && previewError && (
              <div role="alert" className="py-8 space-y-3">
                <p className="text-xs font-semibold text-rose-600">{previewError}</p>
                <button
                  type="button"
                  onClick={() => setPreviewReloadKey((key) => key + 1)}
                  className="px-4 py-1.5 rounded-xl border border-[#E8E0F2] bg-white text-xs font-bold text-[#493A63] hover:bg-[#E9DFFF]"
                >
                  Retry Preview
                </button>
              </div>
            )}
            {!previewLoading && !previewError && previewUrl && isPdf && (
              <iframe src={previewUrl} title={file.name} className="w-full h-96 rounded-xl bg-white" />
            )}
            {!previewLoading && !previewError && previewUrl && isImage && (
              <img src={previewUrl} alt={file.name} className="max-h-96 max-w-full mx-auto rounded-xl" />
            )}
            {!previewLoading && !previewError && previewUrl && textPreviewable && (
              <pre className="text-left text-xs text-[#493A63] bg-white border border-[#E8E0F2] rounded-xl p-4 max-h-96 overflow-auto whitespace-pre-wrap font-mono">
                {previewText || '(Empty text file)'}
              </pre>
            )}
            {!previewLoading && !previewError && previewUrl && !isPdf && !isImage && !textPreviewable && (
              <div className="py-10 space-y-2">
                <p className="text-sm font-bold text-[#493A63]">Document Ready</p>
                <p className="text-xs text-[#776B88]">
                  In-browser preview is not available for this file type, but you can download it or generate an AI summary if it is a DOCX/PDF/TXT file.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {previewUrl && (
                <button
                  type="button"
                  onClick={handleDownload}
                  className="px-4 py-2 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs transition-all"
                >
                  Download
                </button>
              )}
              {canSummarize && (
                <button
                  type="button"
                  onClick={() => setActiveTab('summary')}
                  className="px-4 py-2 rounded-xl border border-[#C9B8E8] bg-[#F8F5FF] hover:bg-[#E9DFFF] text-[#493A63] font-bold text-xs transition-all"
                >
                  ✨ Open AI Summary
                </button>
              )}
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-[#E8E0F2] text-[#776B88] hover:text-[#493A63] font-bold text-xs"
              >
                Close
              </button>
            )}
          </div>
        </div>
      )}

      {/* AI SUMMARY TAB */}
      {activeTab === 'summary' && (
        <div className="space-y-4">
          {!canSummarize ? (
            <div className="p-8 text-center rounded-2xl bg-[#F8F5FF] border border-[#E8E0F2] space-y-2">
              <p className="text-sm font-bold text-[#493A63]">Unsupported Format for AI Summary</p>
              <p className="text-xs text-[#776B88] max-w-md mx-auto">
                AI summarization supports PDF, DOCX, and TXT/Markdown study documents. You can still preview or download this file from the Preview tab.
              </p>
            </div>
          ) : !summary && summaryJobKind ? (
            <div className="p-8 sm:p-10 text-center rounded-2xl bg-[#F8F5FF] border border-[#E8E0F2] space-y-4" aria-live="polite">
              <div className="w-10 h-10 mx-auto rounded-full border-4 border-[#E9DFFF] border-t-[#9B7EDB] animate-spin" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#493A63]">
                  {summaryProgress?.stage === 'extracting'
                    ? 'Extracting document…'
                    : summaryProgress?.stage === 'analyzing'
                      ? 'Building fast extractive summary…'
                      : summaryProgress?.stage === 'chunking'
                        ? `Preparing ${summaryProgress.totalSections || ''} sections…`
                        : summaryProgress?.stage === 'processing-section' && summaryProgress.currentSection
                          ? `Processing section ${summaryProgress.currentSection} of ${summaryProgress.totalSections}…`
                          : summaryProgress?.stage === 'combining'
                            ? 'Combining summaries…'
                            : summaryProgress?.stage === 'enhancing'
                              ? 'Enhancing summary with local AI…'
                              : summaryProgress?.stage === 'saving'
                                ? 'Saving final summary…'
                                : 'Starting AI summarization…'}
                </p>
                <p className="text-xs text-[#776B88]">
                  {summaryProgress?.cachedSections > 0
                    ? `${summaryProgress.cachedSections} completed section${summaryProgress.cachedSections === 1 ? '' : 's'} reused from cache.`
                    : 'Analyzing the original uploaded document with StudySphere AI.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold">
                {[
                  { id: 'extracting', label: '1. Extracting' },
                  { id: 'processing-section', label: '2. Sections' },
                  { id: 'combining', label: '3. Combining' },
                  { id: 'saving', label: '4. Saving' },
                ].map((step) => {
                  const stage = summaryProgress?.stage || 'extracting'
                  const normalizedStage = stage === 'chunking' ? 'processing-section' : stage
                  const active = normalizedStage === step.id
                  return (
                    <span
                      key={step.id}
                      className={`px-2.5 py-1 rounded-full border transition-colors ${
                        active
                          ? 'bg-[#9B7EDB] text-white border-[#9B7EDB]'
                          : 'bg-white text-[#776B88] border-[#E8E0F2]'
                      }`}
                    >
                      {step.label}
                    </span>
                  )
                })}
              </div>
            </div>
          ) : !summary && summaryError ? (
            <div role="alert" className="p-6 rounded-2xl bg-rose-50 border border-rose-200 space-y-3 text-center">
              <p className="text-sm font-bold text-rose-700">Could not summarize this document</p>
              <p className="text-xs text-rose-600 max-w-lg mx-auto">{summaryError}</p>
              <button
                type="button"
                onClick={() => handleGenerateSummary({ forceRegenerate: true })}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition-all"
              >
                Retry AI Summary
              </button>
            </div>
          ) : !summary ? (
            <div className="p-8 text-center rounded-2xl bg-[#F8F5FF] border border-[#E8E0F2] space-y-4">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#E9DFFF] border border-[#C9B8E8] flex items-center justify-center text-2xl">
                ✨
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[#493A63]">No Summary Generated Yet</h3>
                <p className="text-xs text-[#776B88] max-w-md mx-auto">
                  Generate a fast local summary instantly, then optionally enhance it with on-device AI — no cloud required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleGenerateSummary()}
                className="px-5 py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs transition-all inline-flex items-center gap-2"
              >
                <span>✨</span>
                <span>Generate Summary</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {summaryJobKind === 'enhancement' && (
                <div
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F3ECFE] border border-[#C9B8E8] text-[11px] font-semibold text-[#493A63]"
                  aria-live="polite"
                >
                  <span className="w-3 h-3 shrink-0 rounded-full border-2 border-[#C9B8E8] border-t-[#7A58C1] animate-spin" />
                  <span>
                    Generating AI summary — the fast summary below stays available.
                    {summaryProgress?.message ? ` ${summaryProgress.message}` : ''}
                  </span>
                </div>
              )}
              {enhancementError && !summaryJobKind && (
                <div role="alert" className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                  <p className="text-xs font-semibold text-amber-800">
                    AI summary failed. Your fast summary is still available: {enhancementError}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleGenerateSummary()}
                    className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs transition-all"
                  >
                    Retry AI Summary
                  </button>
                </div>
              )}

              {/* Summary Metadata & Regenerate */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2] text-[11px] text-[#776B88]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#493A63]">
                    {summary.meta?.stage === 'extractive'
                      ? 'Fast Summary'
                      : summary.meta?.stage === 'ai-summary' || summary.meta?.stage === 'enhanced'
                        ? 'AI Summary'
                        : summary.cached
                          ? 'Cached Summary'
                          : 'Freshly Generated'}
                  </span>
                  {summary.meta?.wordCount ? <span>• {summary.meta.wordCount.toLocaleString()} words</span> : null}
                  {summary.meta?.pageCount ? <span>• {summary.meta.pageCount} pages</span> : null}
                  {summary.meta?.chunksProcessed > 1 ? (
                    <span>
                      • {summary.meta.chunksProcessed} sections analyzed
                      {summary.meta?.chunksCached > 0 ? ` (${summary.meta.chunksCached} cached)` : ''}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => handleGenerateSummary({ forceRegenerate: true })}
                  disabled={Boolean(summaryJobKind)}
                  className="font-bold text-[#7A58C1] hover:underline disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
                >
                  ↻ Regenerate
                </button>
              </div>

              {/* A. Overview */}
              <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                  A. Overview
                </h3>
                <p className="text-xs text-[#493A63] leading-relaxed">
                  {summary.documentOverview || summary.overview?.summary}
                </p>
                {summary.overview?.objective && (
                  <p className="text-xs text-[#776B88] leading-relaxed">
                    <span className="font-bold text-[#493A63]">Main Objective: </span>
                    {summary.overview.objective}
                  </p>
                )}
                {summary.mainTopics?.length > 0 && (
                  <div className="pt-1">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#776B88] mb-1">
                      Main Topics
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {summary.mainTopics.map((topic) => (
                        <span
                          key={topic}
                          className="px-2.5 py-1 rounded-full bg-[#E9DFFF] border border-[#C9B8E8] text-[11px] font-semibold text-[#493A63]"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {(summary.keyConcepts?.length > 0 || summary.overview?.coreConcepts?.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(summary.keyConcepts?.length ? summary.keyConcepts : summary.overview.coreConcepts).map((concept) => (
                      <span
                        key={concept}
                        className="px-2.5 py-1 rounded-full bg-[#F3ECFE] border border-[#C9B8E8] text-[11px] font-semibold text-[#493A63]"
                      >
                        {concept}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* B. Key Points */}
              {summary.keyPoints?.length > 0 && (
              <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                  B. Key Points
                </h3>
                <ul className="space-y-1.5 text-xs text-[#493A63] list-disc pl-4">
                  {(summary.keyPoints || []).map((point, index) => (
                    <li key={`${index}-${point.slice(0, 20)}`} className="leading-relaxed">
                      {point}
                    </li>
                  ))}
                </ul>
              </section>
              )}

              {/* Section-wise Summary */}
              {summary.sectionSummaries?.length > 0 && (
                <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                    Section-wise Summary
                  </h3>
                  <div className="space-y-2.5">
                    {summary.sectionSummaries.map((entry, index) => (
                      <div key={`${index}-${entry.heading}`} className="space-y-0.5">
                        <p className="text-xs font-bold text-[#493A63]">{entry.heading}</p>
                        <p className="text-[11px] text-[#776B88] leading-relaxed">{entry.summary}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* C. Important Terms / Definitions */}
              {summary.importantTerms?.length > 0 && (
              <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                  C. Important Terms
                </h3>
                <dl className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {summary.importantTerms.map((item, index) => (
                    <div
                      key={`${index}-${item.term}`}
                      className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]"
                    >
                      <dt className="text-xs font-bold text-[#493A63]">{item.term}</dt>
                      <dd className="text-[11px] text-[#776B88] mt-1 leading-relaxed">
                        {item.definition}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
              )}

              {/* Important Formulas */}
              {summary.formulas?.length > 0 && (
                <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                    Important Formulas
                  </h3>
                  <ul className="space-y-1.5">
                    {summary.formulas.map((formula, index) => (
                      <li
                        key={`${index}-${formula.slice(0, 20)}`}
                        className="text-xs text-[#493A63] font-mono bg-[#F8F5FF] border border-[#E8E0F2] rounded-lg px-3 py-1.5 leading-relaxed break-words"
                      >
                        {formula}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Examples & Procedures */}
              {summary.examples?.length > 0 && (
                <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                    Examples &amp; Procedures
                  </h3>
                  <ul className="space-y-1.5 text-xs text-[#493A63] list-disc pl-4">
                    {summary.examples.map((example, index) => (
                      <li key={`${index}-${example.slice(0, 20)}`} className="leading-relaxed">
                        {example}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Key Takeaways */}
              {summary.takeaways?.length > 0 && (
                <section className="p-4 rounded-2xl bg-white border border-[#E8E0F2] space-y-2.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                    Key Takeaways
                  </h3>
                  <ul className="space-y-1.5 text-xs text-[#493A63] list-disc pl-4">
                    {summary.takeaways.map((takeaway, index) => (
                      <li key={`${index}-${takeaway.slice(0, 20)}`} className="leading-relaxed">
                        {takeaway}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* D. Conclusion — skipped for the prose-only AI summary, whose
                  takeaway would just duplicate the overview. */}
              {summary.meta?.stage !== 'ai-summary' && (
              <section className="p-4 rounded-2xl bg-[#F8F5FF] border border-[#E8E0F2] space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#7A58C1]">
                  D. Conclusion
                </h3>
                <p className="text-xs font-semibold text-[#493A63] leading-relaxed">
                  {summary.conclusion?.takeaway}
                </p>
                {summary.conclusion?.significance &&
                  summary.conclusion.significance !== summary.conclusion.takeaway && (
                    <p className="text-xs text-[#776B88] leading-relaxed">
                      {summary.conclusion.significance}
                    </p>
                  )}
              </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* EDIT TAB (Member 1 TipTap Collaborative Editor) */}
      {activeTab === 'edit' && canEdit && (
        <CollaborativeDocumentEditor
          file={file}
          groupId={groupId}
          onClose={() => {
            setActiveTab('preview')
            setPreviewReloadKey((key) => key + 1)
            setGeneratedSummaryState(null)
            if (onFileChanged) onFileChanged()
          }}
        />
      )}
    </div>
  )
}
