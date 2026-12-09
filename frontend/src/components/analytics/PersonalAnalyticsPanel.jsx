import { useEffect, useState } from 'react'
import analyticsService from '../../services/analyticsService'

const RANGE_OPTIONS = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
]

const UTC_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

const formatHours = (hours) => `${Number(hours).toFixed(2)} h`

const formatUtcDate = (date) =>
  UTC_DATE_FORMATTER.format(new Date(`${date}T00:00:00.000Z`))

const getCurrentUtcWeekStart = () => {
  const now = new Date()
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  return monday.toISOString().slice(0, 10)
}

function MetricCard({ label, value, detail, icon, tone }) {
  return (
    <div className={`card-soft p-4 bg-gradient-to-br from-white ${tone} border-[#E8E0F2]`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-wider text-[#776B88]">{label}</p>
          <p className="text-xl md:text-2xl font-extrabold text-[#493A63] mt-1">{value}</p>
          {detail && <p className="text-[11px] text-[#776B88] mt-1">{detail}</p>}
        </div>
        <span className="text-xl" aria-hidden="true">{icon}</span>
      </div>
    </div>
  )
}

function FocusBars({ rows, emptyMessage, includeCompletedTasks = false }) {
  const maxHours = Math.max(0, ...rows.map((row) => row.focusHours))
  const labelEvery = Math.max(1, Math.ceil(rows.length / 12))

  return (
    <div>
      {rows.every((row) => row.focusHours === 0 && (!includeCompletedTasks || row.completedTasks === 0)) && (
        <p className="text-xs text-[#776B88] mb-3">{emptyMessage}</p>
      )}
      <div className="overflow-x-auto pb-2">
        <div className="flex items-end gap-1.5 min-w-max h-40">
          {rows.map((row, index) => {
            const height = maxHours > 0 && row.focusHours > 0
              ? Math.max(4, (row.focusHours / maxHours) * 100)
              : 0
            const displayDate = index % labelEvery === 0 || index === rows.length - 1
            const title = `${row.date}: ${formatHours(row.focusHours)} focus${
              includeCompletedTasks ? `, ${row.completedTasks} completed tasks` : ''
            }`

            return (
              <div
                key={row.date}
                className="flex flex-col items-center justify-end gap-1 w-8 h-full"
                title={title}
                aria-label={title}
              >
                <div className="flex items-end w-full h-28">
                  <div
                    className="w-full rounded-t-md bg-[#9B7EDB] transition-all"
                    style={{ height: `${height}%` }}
                  />
                </div>
                {includeCompletedTasks && (
                  <span className="text-[9px] leading-none font-bold text-[#776B88]">
                    {row.completedTasks} task{row.completedTasks === 1 ? '' : 's'}
                  </span>
                )}
                <span className="h-3 text-[9px] font-semibold text-[#776B88] whitespace-nowrap">
                  {displayDate ? formatUtcDate(row.date) : ''}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function SubjectFocusChart({ subjects, unassignedSubject }) {
  const entries = [
    ...subjects.map((entry) => ({ label: entry.subject, focusHours: entry.focusHours })),
    ...(unassignedSubject.focusHours > 0
      ? [{ label: 'Unassigned subject', focusHours: unassignedSubject.focusHours }]
      : []),
  ].filter((entry) => entry.focusHours > 0)
  const totalHours = entries.reduce((sum, entry) => sum + entry.focusHours, 0)

  if (entries.length === 0) {
    return <p className="text-xs text-[#776B88]">No subject-linked focus time in this range.</p>
  }

  return (
    <div className="space-y-3">
      {entries.map((entry) => {
        const share = totalHours > 0 ? (entry.focusHours / totalHours) * 100 : 0
        return (
          <div key={entry.label}>
            <div className="flex items-center justify-between gap-3 text-xs mb-1">
              <span className="font-semibold text-[#493A63] truncate">{entry.label}</span>
              <span className="font-bold text-[#776B88] shrink-0">
                {formatHours(entry.focusHours)} · {share.toFixed(1)}%
              </span>
            </div>
            <div
              className="h-2.5 rounded-full bg-[#F3ECFE] overflow-hidden"
              role="img"
              aria-label={`${entry.label}: ${formatHours(entry.focusHours)}, ${share.toFixed(1)} percent of subject-linked focus`}
            >
              <div
                className="h-full rounded-full bg-[#9B7EDB]"
                style={{ width: `${share}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function SubjectTaskProgress({ subjects, unassignedSubject }) {
  const entries = [
    ...subjects
      .filter((entry) => entry.totalTasks > 0)
      .map((entry) => ({ label: entry.subject, ...entry })),
    ...(unassignedSubject.totalTasks > 0
      ? [{ label: 'Unassigned subject', ...unassignedSubject }]
      : []),
  ]

  if (entries.length === 0) {
    return <p className="text-xs text-[#776B88]">No tasks with subject progress in this scope.</p>
  }

  return (
    <div className="space-y-3">
      {entries.map((entry) => (
        <div key={entry.label} className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-bold text-[#493A63] truncate">{entry.label}</span>
            <span className="font-extrabold text-[#7A58C1] shrink-0">
              {entry.completionPercentage.toFixed(1)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-white overflow-hidden mt-2">
            <div
              className="h-full rounded-full bg-[#9B7EDB]"
              style={{ width: `${entry.completionPercentage}%` }}
            />
          </div>
          <p className="text-[10px] text-[#776B88] mt-1.5">
            {entry.completedTasks} of {entry.totalTasks} completed · {entry.pendingTasks} pending ·{' '}
            {entry.inReviewTasks} in review · {entry.inProgressTasks} in progress
          </p>
        </div>
      ))}
    </div>
  )
}

export default function PersonalAnalyticsPanel() {
  const [range, setRange] = useState('7d')
  const [weekStart] = useState(getCurrentUtcWeekStart)
  const [snapshot, setSnapshot] = useState(null)
  const [loadedKey, setLoadedKey] = useState('')
  const [failure, setFailure] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const requestKey = `${range}:${weekStart}:${requestVersion}`
  const currentFailure = failure?.key === requestKey ? failure.message : ''
  const isLoaded = loadedKey === requestKey
  const isLoading = !isLoaded && !currentFailure

  useEffect(() => {
    let cancelled = false

    Promise.all([
      analyticsService.getPersonalAnalytics(range),
      analyticsService.getSubjectAnalytics(range),
      analyticsService.getWeeklyAnalytics(weekStart),
    ])
      .then(([personalResponse, subjectResponse, weeklyResponse]) => {
        if (cancelled) return

        const personal = personalResponse.data?.data
        const subjects = subjectResponse.data?.data
        const weekly = weeklyResponse.data?.data
        if (
          !personal?.focus ||
          !personal?.tasks ||
          !Array.isArray(subjects?.subjects) ||
          !subjects?.unassignedSubject ||
          !Array.isArray(weekly?.dailyBreakdown)
        ) {
          throw new Error('The analytics response was incomplete.')
        }

        setSnapshot({ personal, subjects, weekly })
        setLoadedKey(requestKey)
      })
      .catch((error) => {
        if (cancelled) return
        setFailure({
          key: requestKey,
          message: error.response?.data?.message || error.message || 'Unable to load personal analytics.',
        })
      })

    return () => {
      cancelled = true
    }
  }, [range, weekStart, requestVersion, requestKey])

  const retry = () => {
    setRequestVersion((version) => version + 1)
  }

  return (
    <section className="card-soft p-5 md:p-6 bg-white border-[#E8E0F2] space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl" aria-hidden="true">📈</span>
            <h2 className="text-lg font-bold text-[#493A63]">Personal Study Analytics</h2>
          </div>
          <p className="text-xs text-[#776B88] mt-1">
            Focus metrics and subject activity use UTC dates and saved focus sessions.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="Analytics date range">
          {RANGE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={range === option.value}
              onClick={() => {
                setRange(option.value)
                setRequestVersion((version) => version + 1)
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                range === option.value
                  ? 'bg-[#9B7EDB] text-white'
                  : 'bg-[#F8F5FF] border border-[#E8E0F2] text-[#776B88] hover:text-[#493A63]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-5" aria-live="polite" aria-label="Loading personal analytics">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="h-24 rounded-2xl bg-[#F3ECFE] animate-pulse" />
            ))}
          </div>
          <div className="h-44 rounded-2xl bg-[#F8F5FF] animate-pulse" />
        </div>
      ) : currentFailure ? (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold text-rose-700">⚠ {currentFailure}</p>
          <button
            type="button"
            onClick={retry}
            className="text-xs font-bold text-rose-700 underline cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : snapshot && isLoaded ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <MetricCard
              label="Total focus time"
              value={formatHours(snapshot.personal.focus.totalHours)}
              detail={`Selected range: ${RANGE_OPTIONS.find((option) => option.value === range)?.label}`}
              icon="⏱️"
              tone="to-[#F3ECFE]"
            />
            <MetricCard
              label="Average per day"
              value={formatHours(snapshot.personal.focus.averageDailyHours)}
              detail="Calendar-day average"
              icon="📅"
              tone="to-[#FCF9EE]"
            />
            <MetricCard
              label="Current streak"
              value={`${snapshot.personal.focus.currentStreak} days`}
              detail="Provided by analytics API"
              icon="🔥"
              tone="to-[#FDF5F1]"
            />
            <MetricCard
              label="Longest streak"
              value={`${snapshot.personal.focus.longestStreak} days`}
              detail="Positive-duration study days"
              icon="🏅"
              tone="to-[#EBF7EE]"
            />
            <MetricCard
              label="Active study days"
              value={`${snapshot.personal.focus.activeStudyDays}`}
              detail="In the selected range"
              icon="🌱"
              tone="to-[#F3ECFE]"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <MetricCard
              label="Current task scope"
              value={`${snapshot.personal.tasks.completed} / ${snapshot.personal.tasks.total}`}
              detail={`${snapshot.personal.tasks.completionPercentage.toFixed(1)}% complete · ${snapshot.personal.tasks.pending} pending · ${snapshot.personal.tasks.inReview} in review · ${snapshot.personal.tasks.inProgress} in progress`}
              icon="✅"
              tone="to-[#EBF7EE]"
            />
            <MetricCard
              label="Tasks assigned to you"
              value={`${snapshot.personal.tasks.assigned.completed} / ${snapshot.personal.tasks.assigned.total}`}
              detail={`${snapshot.personal.tasks.assigned.completionPercentage.toFixed(1)}% complete · ${snapshot.personal.tasks.assigned.pending} pending · ${snapshot.personal.tasks.assigned.inReview} in review · ${snapshot.personal.tasks.assigned.inProgress} in progress`}
              icon="📌"
              tone="to-[#FCF9EE]"
            />
            <MetricCard
              label="Tasks completed by you"
              value={`${snapshot.personal.tasks.completedByUser}`}
              detail="In active groups, regardless of assignee; separate from assignment counts."
              icon="🎯"
              tone="to-[#FDF5F1]"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#493A63]">Daily focus activity</h3>
                  <p className="text-[10px] text-[#776B88] mt-1">UTC start dates · focus sessions only</p>
                </div>
                {range === 'all' && snapshot.personal.focus.dailyBreakdown.length > 90 && (
                  <span className="text-[10px] text-[#776B88] text-right">
                    Latest 90 days shown
                  </span>
                )}
              </div>
              <FocusBars
                rows={
                  range === 'all'
                    ? snapshot.personal.focus.dailyBreakdown.slice(-90)
                    : snapshot.personal.focus.dailyBreakdown
                }
                emptyMessage="No focus time recorded in this range."
              />
            </div>

            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-[#493A63]">Weekly activity</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Week of {formatUtcDate(snapshot.weekly.weekStart)} (UTC) · focus hours and completed tasks
                </p>
              </div>
              <FocusBars
                rows={snapshot.weekly.dailyBreakdown}
                emptyMessage="No focus time or completed tasks this week."
                includeCompletedTasks
              />
              <p className="text-[10px] text-[#776B88] mt-2">
                Week total: {formatHours(snapshot.weekly.totals.focusHours)} focus ·{' '}
                {snapshot.weekly.totals.completedTasks} tasks completed
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-4">
                <h3 className="text-sm font-bold text-[#493A63]">Subject-wise focus time</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Actual saved subject values; unassigned sessions stay separate.
                </p>
              </div>
              <SubjectFocusChart
                subjects={snapshot.subjects.subjects}
                unassignedSubject={snapshot.subjects.unassignedSubject}
              />
            </div>

            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-4">
                <h3 className="text-sm font-bold text-[#493A63]">Subject-wise task progress</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Task statuses are shown separately: Pending (To Do), In Progress, In Review, and Completed.
                </p>
              </div>
              <SubjectTaskProgress
                subjects={snapshot.subjects.subjects}
                unassignedSubject={snapshot.subjects.unassignedSubject}
              />
            </div>
          </div>

          <p className="text-[10px] leading-relaxed text-[#776B88] border-t border-[#E8E0F2] pt-3">
            Study time includes completed and interrupted focus sessions; abandoned sessions and breaks
            are excluded. A session’s full duration is attributed to its UTC start date. Task status
            counts are current snapshots and are not restricted by the focus date range. The current
            task scope includes tasks assigned to you and unassigned tasks you created in active groups.
            The assigned metric only counts assignments to you. “Completed by you” is a separate
            completedBy count regardless of assignee and is not added to either task total.
          </p>
        </>
      ) : null}
    </section>
  )
}
