import { useEffect, useState } from 'react'
import focusService from '../../services/focusService'
import api from '../../services/api'

const PERIODS = [
  { value: 'daily', label: 'Daily (14 days)' },
  { value: 'weekly', label: 'Weekly (8 weeks)' },
  { value: 'monthly', label: 'Monthly (6 months)' },
  { value: 'yearly', label: 'This year, day by day' },
]

const TYPES = [
  { value: 'ALL', label: 'All types' },
  { value: 'FOCUS', label: 'Focus only' },
  { value: 'SHORT_BREAK', label: 'Short breaks' },
  { value: 'LONG_BREAK', label: 'Long breaks' },
]

const formatMinutes = (seconds) => {
  const mins = Math.round((seconds || 0) / 60)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  return `${h}h ${mins % 60}m`
}

const fmtTime = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    : '???'

const fmtDate = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : '???'

const STATUS_STYLES = {
  COMPLETED: 'bg-emerald-100 text-emerald-800',
  INTERRUPTED: 'bg-amber-100 text-amber-800',
  ABANDONED: 'bg-slate-100 text-slate-700',
}

export default function FocusReportPanel() {
  const [period, setPeriod] = useState('daily')
  const [type, setType] = useState('ALL')
  const [groupId, setGroupId] = useState('ALL')
  const [groups, setGroups] = useState([])

  const [report, setReport] = useState(null)
  const [recent, setRecent] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let cancelled = false
    const fetchReport = async () => {
      try {
        const params = { period, type: type || 'ALL' }
        if (groupId !== 'ALL') params.groupId = groupId
        const res = await focusService.getFocusReport(params)
        const sessionsRes = await focusService.getSessions({ limit: 8, page: 1 })

        if (cancelled) return
        setError('')
        setReport(res.data?.data || null)
        setRecent(sessionsRes.data?.data || [])
      } catch (err) {
        if (cancelled) return
        console.error('Unable to load focus report:', err)
        setError(err.response?.data?.message || 'Unable to load focus report')
        setReport(null)
        setRecent([])
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    fetchReport()
    return () => {
      cancelled = true
    }
  }, [period, type, groupId, retryCount])

  useEffect(() => {
    const loadGroups = async () => {
      try {
        const res = await api.get('/groups/me')
        setGroups(res.data?.data || [])
      } catch {
        setGroups([])
      }
    }
    loadGroups()
  }, [])

  const maxSeconds = Math.max(
    1,
    ...(report?.buckets || []).map((b) => b.focusSeconds + b.breakSeconds)
  )

  const downloadCsv = async () => {
    if (!report) return
    setDownloading(true)
    try {
      const lines = [['Date', 'Focus (min)', 'Break (min)', 'Completed', 'Interrupted']]
      report.buckets.forEach((b) => {
        lines.push([
          b.key,
          Math.round(b.focusSeconds / 60),
          Math.round(b.breakSeconds / 60),
          b.completedCount,
          b.interruptedCount,
        ])
      })
      lines.push([])
      lines.push([
        'TOTAL',
        Math.round(report.totals.focusSeconds / 60),
        Math.round(report.totals.breakSeconds / 60),
        report.totals.completedCount,
        report.totals.interruptedCount,
      ])
      lines.push([])
      lines.push(['Session type', 'Status', 'Start', 'End', 'Duration (min)'])
      recent.forEach((s) => {
        lines.push([
          s.sessionType || 'FOCUS',
          s.status || 'COMPLETED',
          new Date(s.startTime).toLocaleString(),
          new Date(s.endTime).toLocaleString(),
          Math.round((s.duration || 0) / 60),
        ])
      })

      const csv = lines.map((row) => row.map((c) => `"${String(c ?? '')}"`).join(',')).join('\n')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `focus-report-${period}-${new Date().toISOString().split('T')[0]}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <section
      aria-labelledby="focus-history-reports-title"
      className="card-soft space-y-7 bg-white p-5 md:p-7"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-xl" aria-hidden="true">📊</span>
            <h2 id="focus-history-reports-title" className="text-2xl font-extrabold tracking-tight text-[#493A63] md:text-3xl">
              Focus History &amp; Reports
            </h2>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-[#776B88]">
            Review individual sessions and explore filtered focus trends.
          </p>
        </div>
        <button
          onClick={downloadCsv}
          disabled={downloading || !report}
          className="rounded-xl bg-[#E9DFFF] px-4 py-2.5 text-xs font-bold text-[#493A63] transition-colors hover:bg-[#D8C8ED] disabled:opacity-50"
        >
          ⬇ {downloading ? 'Preparing...' : 'Download CSV'}
        </button>
      </header>

      <section aria-labelledby="focus-reports-title" className="space-y-4">
        <div>
          <h3 id="focus-reports-title" className="text-lg font-extrabold tracking-tight text-[#493A63]">Focus Reports</h3>
          <p className="mt-1 text-xs text-[#776B88]">
            Filter by time period, session type, or study group.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              onClick={() => {
                if (period === p.value) return
                setLoading(true)
                setError('')
                setPeriod(p.value)
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                period === p.value
                  ? 'bg-[#9B7EDB] text-white shadow-xs'
                  : 'border border-[#E8E0F2] bg-[#F8F5FF] text-[#776B88] hover:text-[#493A63]'
              }`}
            >
              {p.label}
            </button>
          ))}

          <select
            aria-label="Filter report by session type"
            value={type}
            onChange={(e) => {
              setLoading(true)
              setError('')
              setType(e.target.value)
            }}
            className="ml-auto rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] px-2.5 py-1.5 text-xs font-bold text-[#493A63] focus:outline-none"
          >
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter report by study group"
            value={groupId}
            onChange={(e) => {
              setLoading(true)
              setError('')
              setGroupId(e.target.value)
            }}
            className="rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] px-2.5 py-1.5 text-xs font-bold text-[#493A63] focus:outline-none"
          >
            <option value="ALL">All groups</option>
            {groups.map((g) => (
              <option key={g._id || g.id} value={g._id || g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="flex h-48 items-end gap-2 rounded-3xl border border-[#E8E0F2] bg-gradient-to-br from-[#F8F5FF] to-white p-5" aria-label="Loading focus report">
            {Array.from({ length: 14 }).map((_, i) => (
              <div
                key={i}
                className="flex-1 animate-pulse rounded-t-lg bg-[#D9CCF0]"
                style={{ height: `${30 + ((i * 37) % 60)}%` }}
              />
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="flex items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700">
            <span>⚠ {error}</span>
            <button
              onClick={() => {
                setLoading(true)
                setError('')
                setRetryCount((count) => count + 1)
              }}
              className="shrink-0 font-bold underline"
            >
              Retry
            </button>
          </div>
        ) : !report || report.totals.totalTimeSeconds === 0 ? (
          <div className="rounded-3xl bg-[#E8F4EA] p-9 text-center">
            <p className="mb-2 text-3xl" aria-hidden="true">🌱</p>
            <p className="text-sm font-bold text-[#493A63]">No sessions in this range yet</p>
            <p className="mt-1 text-xs text-[#776B88]">
              Start a focus session in the library and it will show up here.
            </p>
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-2 overflow-hidden rounded-3xl bg-[#F0EAF8] xl:grid-cols-4">
              <div className="border-b border-r border-[#CBBBE3] p-4 sm:p-5 xl:border-b-0">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-[#776B88]">Focus time</dt>
                <dd className="mt-2 text-2xl font-extrabold text-[#6242A3]">{formatMinutes(report.totals.focusSeconds)}</dd>
              </div>
              <div className="border-b border-[#CBBBE3] p-4 sm:p-5 xl:border-b-0 xl:border-r">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-[#776B88]">Break time</dt>
                <dd className="mt-2 text-2xl font-extrabold text-[#B86E7D]">{formatMinutes(report.totals.breakSeconds)}</dd>
              </div>
              <div className="border-r border-[#CBBBE3] p-4 sm:p-5">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-[#776B88]">Sessions</dt>
                <dd className="mt-2 text-2xl font-extrabold text-[#4C8A78]">
                  {report.totals.completedCount}
                  <span className="ml-1 text-xs font-semibold text-[#776B88]">
                    +{report.totals.interruptedCount} interrupted
                  </span>
                </dd>
              </div>
              <div className="p-4 sm:p-5">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-[#776B88]">Completion rate</dt>
                <dd className="mt-2 text-2xl font-extrabold text-[#4D829A]">{report.totals.completionRate}%</dd>
              </div>
            </dl>

            <figure className="rounded-3xl bg-[#E8F3F7] p-5 sm:p-6">
              <div className="mb-4">
                <h4 className="text-lg font-extrabold text-[#493A63]">Focus and break activity</h4>
                <p className="mt-1 text-[10px] text-[#776B88]">
                  Focus and break duration by {period} period.
                </p>
              </div>
              <div className="overflow-x-auto pb-2">
                <div style={{ minWidth: `${Math.max(560, Math.min(report.buckets.length * 16, 1800))}px` }}>
                  <div className="flex h-48 items-end gap-1.5 border-b border-[#E8E0F2]">
                    {report.buckets.map((b) => {
                      const focusH = (b.focusSeconds / maxSeconds) * 100
                      const breakH = (b.breakSeconds / maxSeconds) * 100
                      const hasData = b.focusSeconds + b.breakSeconds > 0
                      return (
                        <div
                          key={b.key}
                          className="group relative flex h-full flex-1 flex-col justify-end"
                          title={`${b.key}: ${formatMinutes(b.focusSeconds)} focus, ${formatMinutes(b.breakSeconds)} break (${b.completedCount} completed)`}
                        >
                          <div
                            className="w-full rounded-t-md bg-[#9B7EDB] transition-colors group-hover:bg-[#7A58C1]"
                            style={{ height: `${focusH}%`, minHeight: b.focusSeconds > 0 ? 4 : 0 }}
                          />
                          <div
                            className={`w-full bg-[#F4C9B4] ${b.focusSeconds > 0 ? '' : 'rounded-t-md'}`}
                            style={{ height: `${breakH}%`, minHeight: b.breakSeconds > 0 ? 4 : 0 }}
                          />
                          {!hasData && <div className="h-1 w-full rounded bg-[#F3ECFE]" />}
                        </div>
                      )
                    })}
                  </div>
                  <div className="mt-2 flex gap-1.5">
                    {report.buckets.map((b, i) => (
                      <div key={b.key} className="flex-1 truncate text-center text-[9px] font-bold text-[#776B88]">
                        {report.buckets.length <= 14 || i % 5 === 0 ? b.label.replace('Week of ', '') : ''}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <figcaption className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[10px] font-bold text-[#776B88]">
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded bg-[#9B7EDB]" /> Focus
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded bg-[#F4C9B4]" /> Break
                </span>
                <span className="sm:ml-auto">Hover a bar for details</span>
              </figcaption>
            </figure>
          </>
        )}
      </section>

      <section aria-labelledby="focus-history-title" className="border-t border-[#E8E0F2] pt-6">
        <div className="mb-3">
          <h3 id="focus-history-title" className="text-base font-extrabold tracking-tight text-[#493A63]">Focus History</h3>
          <p className="mt-1 text-xs text-[#776B88]">Your eight most recent recorded sessions.</p>
        </div>
        {loading ? (
          <div className="space-y-3" aria-label="Loading focus session history">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-12 animate-pulse rounded-xl bg-[#F8F5FF]" />
            ))}
          </div>
        ) : error ? (
          <p className="text-xs text-[#776B88]">Session history is unavailable while the report cannot be loaded.</p>
        ) : recent.length === 0 ? (
          <p className="rounded-2xl bg-[#FBE9ED] p-5 text-sm text-[#776B88]">
            No sessions recorded yet. Your first focus session will appear here.
          </p>
        ) : (
          <div className="ml-1 border-l-2 border-[#D8C8ED] pl-5">
            {recent.map((s) => (
              <article key={s._id} className="relative flex flex-wrap items-center gap-3 border-b border-[#EEE8F4] py-3 last:border-b-0">
                <span aria-hidden="true" className="absolute -left-[27px] h-3 w-3 rounded-full border-2 border-white bg-[#9B7EDB] shadow-sm" />
                <span aria-hidden="true" className="text-lg">
                  {s.sessionType === 'FOCUS' ? '🍅' : s.sessionType === 'SHORT_BREAK' ? '☕' : '🌴'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-[#493A63]">
                    {fmtDate(s.startTime)} · {fmtTime(s.startTime)}–{fmtTime(s.endTime)}
                    {s.groupId?.name ? ` · ${s.groupId.name}` : ''}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#776B88]">
                    {Math.round((s.duration || 0) / 60)} min {s.sessionType === 'FOCUS' ? 'focused' : 'break'}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2 py-1 text-[9px] font-bold uppercase ${
                    STATUS_STYLES[s.status] || 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {s.status}
                </span>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
