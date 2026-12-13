import { useEffect, useState } from 'react'
import analyticsService from '../../services/analyticsService'
import focusService from '../../services/focusService'
import api from '../../services/api'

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
const formatMinutes = (seconds) => {
  const mins = Math.round((seconds || 0) / 60)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  return `${hours}h ${mins % 60}m`
}

const formatUtcDate = (date) =>
  UTC_DATE_FORMATTER.format(new Date(`${date}T00:00:00.000Z`))

const getCurrentUtcWeekStart = () => {
  const now = new Date()
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  return monday.toISOString().slice(0, 10)
}

function MetricCard({ label, value, detail, icon }) {
  return (
    <div className="min-w-0 px-3 py-5 text-center sm:px-4 md:py-6">
      <span aria-hidden="true" className="mb-1 block text-lg">{icon}</span>
      <p className="text-2xl font-extrabold leading-tight text-[#493A63] md:text-3xl">{value}</p>
      <p className="mt-1 text-[10px] font-black uppercase tracking-[.1em] text-[#6242A3]">{label}</p>
      {detail && <p className="mx-auto mt-2 max-w-[18rem] text-[11px] leading-relaxed text-[#776B88]">{detail}</p>}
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
      <div className="w-full pb-2">
        <div className="flex h-48 w-full items-end gap-2">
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
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
                title={title}
                aria-label={title}
              >
                <div className="flex h-36 w-full items-end justify-center">
                  <div
                    className="w-3/5 max-w-12 rounded-t-md bg-gradient-to-t from-[#7655BC] to-[#B7A0E2] transition-all"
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
              className="h-3 overflow-hidden rounded-full bg-[#F3ECFE]"
              role="img"
              aria-label={`${entry.label}: ${formatHours(entry.focusHours)}, ${share.toFixed(1)} percent of subject-linked focus`}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#B7A0E2] to-[#7655BC]"
                style={{ width: `${share}%` }}
              />
            </div>
          </div>
        )
      })}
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
  const [todayFocus, setTodayFocus] = useState({ loading: true, seconds: null, error: false })
  const [communities, setCommunities] = useState({ loading: true, count: null, error: false })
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

  useEffect(() => {
    let cancelled = false

    Promise.allSettled([focusService.getFocusStats(), api.get('/groups/me')]).then(
      ([focusResult, groupsResult]) => {
        if (cancelled) return

        if (focusResult.status === 'fulfilled') {
          const seconds = focusResult.value.data?.data?.todaySeconds
          if (typeof seconds === 'number' && Number.isFinite(seconds)) {
            setTodayFocus({ loading: false, seconds, error: false })
          } else {
            setTodayFocus({ loading: false, seconds: null, error: true })
          }
        } else {
          console.error('Unable to load today focus time:', focusResult.reason)
          setTodayFocus({ loading: false, seconds: null, error: true })
        }

        if (groupsResult.status === 'fulfilled') {
          const groups = groupsResult.value.data?.data
          if (Array.isArray(groups)) {
            setCommunities({ loading: false, count: groups.length, error: false })
          } else {
            setCommunities({ loading: false, count: null, error: true })
          }
        } else {
          console.error('Unable to load study communities:', groupsResult.reason)
          setCommunities({ loading: false, count: null, error: true })
        }
      },
    )

    return () => {
      cancelled = true
    }
  }, [])

  const retry = () => {
    setRequestVersion((version) => version + 1)
  }

  return (
    <section aria-labelledby="personal-analytics-title" className="card-soft space-y-7 bg-white p-5 md:p-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-xl" aria-hidden="true">📈</span>
            <h2 id="personal-analytics-title" className="text-2xl font-extrabold tracking-tight text-[#493A63] md:text-3xl">Personal Analytics</h2>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-[#776B88]">
            Your study habits, focus history, goals, and productivity in one place.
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
                  ? 'bg-[#7655BC] text-white shadow-sm'
                  : 'bg-[#F3ECFE] text-[#6242A3] hover:bg-[#E9DFFF]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-[#B9D7C6] overflow-hidden rounded-3xl bg-[#E8F4EA] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <MetricCard
          label="Study streak"
          value={
            isLoaded && snapshot
              ? `${snapshot.personal.focus.currentStreak} days`
              : currentFailure
                ? 'Unavailable'
                : 'Loading…'
          }
          detail={
            currentFailure
              ? 'The streak could not be loaded.'
              : 'Consecutive days with recorded focus'
          }
          icon="🔥"
        />
        <MetricCard
          label="Focus time today"
          value={
            todayFocus.loading
              ? 'Loading…'
              : todayFocus.error
                ? 'Unavailable'
                : formatMinutes(todayFocus.seconds)
          }
          detail={todayFocus.error ? 'Today’s focus total could not be loaded.' : 'Saved focus sessions today'}
          icon="⏱️"
        />
        <MetricCard
          label="Study communities"
          value={
            communities.loading
              ? 'Loading…'
              : communities.error
                ? 'Unavailable'
                : `${communities.count} group${communities.count === 1 ? '' : 's'}`
          }
          detail={communities.error ? 'Your group list could not be loaded.' : 'Groups you have joined'}
          icon="👥"
        />
      </div>

      {isLoading ? (
        <div className="space-y-5" aria-live="polite" aria-label="Loading personal analytics">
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
          <div>
            <h3 className="mb-2 text-lg font-extrabold tracking-tight text-[#493A63]">Task progress</h3>
            <div className="grid grid-cols-1 divide-y divide-[#E5CDB8] overflow-hidden rounded-3xl bg-[#FFF2DF] xl:grid-cols-3 xl:divide-x xl:divide-y-0">
              <MetricCard
                label="Current task scope"
                value={`${snapshot.personal.tasks.completed} / ${snapshot.personal.tasks.total}`}
                detail={`${snapshot.personal.tasks.completionPercentage.toFixed(1)}% complete · ${snapshot.personal.tasks.pending} pending · ${snapshot.personal.tasks.inReview} in review · ${snapshot.personal.tasks.inProgress} in progress`}
                icon="✅"
              />
              <MetricCard
                label="Tasks assigned to you"
                value={`${snapshot.personal.tasks.assigned.completed} / ${snapshot.personal.tasks.assigned.total}`}
                detail={`${snapshot.personal.tasks.assigned.completionPercentage.toFixed(1)}% complete · ${snapshot.personal.tasks.assigned.pending} pending · ${snapshot.personal.tasks.assigned.inReview} in review · ${snapshot.personal.tasks.assigned.inProgress} in progress`}
                icon="📌"
              />
              <MetricCard
                label="Tasks completed by you"
                value={`${snapshot.personal.tasks.completedByUser}`}
                detail="In active groups, regardless of assignee; separate from assignment counts."
                icon="🎯"
              />
            </div>
          </div>

          <div className="rounded-3xl bg-[#FBE9ED] p-5 md:p-6">
            <div className="mb-4">
              <h3 className="text-lg font-extrabold text-[#493A63]">Weekly activity</h3>
              <p className="mt-1 text-xs text-[#776B88]">
                Week of {formatUtcDate(snapshot.weekly.weekStart)} (UTC) · focus hours and completed tasks
              </p>
            </div>
            <FocusBars
              rows={snapshot.weekly.dailyBreakdown}
              emptyMessage="No focus time or completed tasks this week."
              includeCompletedTasks
            />
            <p className="mt-3 text-xs font-medium text-[#776B88]">
              Week total: {formatHours(snapshot.weekly.totals.focusHours)} focus ·{' '}
              {snapshot.weekly.totals.completedTasks} tasks completed
            </p>
          </div>

          <div className="rounded-3xl bg-[#E8F4EA] p-5 md:p-6">
            <div className="mb-4">
              <h3 className="text-lg font-extrabold text-[#493A63]">Subject-wise focus time</h3>
              <p className="mt-1 text-xs text-[#776B88]">
                Actual saved subject values; unassigned sessions stay separate.
              </p>
            </div>
            <SubjectFocusChart
              subjects={snapshot.subjects.subjects}
              unassignedSubject={snapshot.subjects.unassignedSubject}
            />
          </div>
        </>
      ) : null}

    </section>
  )
}
