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
const formatUtcDate = (date) => UTC_DATE_FORMATTER.format(new Date(`${date}T00:00:00.000Z`))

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

function ActivityBars({
  rows,
  emptyMessage,
  showParticipants = false,
  showCompletedTasks = false,
}) {
  const hasActivity = rows.some((row) =>
    row.focusHours > 0 || (showCompletedTasks && row.completedTasks > 0),
  )
  const maxHours = Math.max(0, ...rows.map((row) => row.focusHours))
  const labelEvery = Math.max(1, Math.ceil(rows.length / 12))

  if (rows.length === 0 || !hasActivity) {
    return <p className="text-xs text-[#776B88]">{emptyMessage}</p>
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex items-end gap-1.5 min-w-max h-44">
        {rows.map((row, index) => {
          const height = maxHours > 0 && row.focusHours > 0
            ? Math.max(4, (row.focusHours / maxHours) * 100)
            : 0
          const displayDate = index % labelEvery === 0 || index === rows.length - 1
          const details = [
            `${row.date}: ${formatHours(row.focusHours)} group focus`,
            ...(showParticipants ? [`${row.activeParticipants} active participants`] : []),
            ...(showCompletedTasks ? [`${row.completedTasks} completed tasks`] : []),
          ]
          const title = details.join(', ')

          return (
            <div
              key={row.date}
              className="flex flex-col items-center justify-end gap-1 w-9 h-full"
              title={title}
              aria-label={title}
            >
              <div className="flex items-end w-full h-28">
                <div
                  className="w-full rounded-t-md bg-[#9B7EDB] transition-all"
                  style={{ height: `${height}%` }}
                />
              </div>
              {showParticipants && (
                <span className="text-[9px] leading-none font-bold text-[#776B88]">
                  {row.activeParticipants} member{row.activeParticipants === 1 ? '' : 's'}
                </span>
              )}
              {showCompletedTasks && (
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
  )
}

function SubjectProgress({ tasks }) {
  const subjectRows = (tasks.subjectProgress || []).map((subject) => ({
    label: subject.subject,
    ...subject,
  }))
  const unassigned = tasks.unassignedSubject
  const entries = [
    ...subjectRows.filter((entry) => entry.totalTasks > 0 || entry.focusHours > 0),
    ...(unassigned.totalTasks > 0 || unassigned.focusHours > 0
      ? [{ label: 'Unassigned subject', ...unassigned }]
      : []),
  ]

  if (entries.length === 0) {
    return <p className="text-xs text-[#776B88]">No subject-linked group focus or tasks in this scope.</p>
  }

  return (
    <div className="space-y-3">
      {entries.map((entry) => (
        <div key={entry.label} className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#493A63] truncate">{entry.label}</span>
            <span className="text-xs font-bold text-[#776B88]">{formatHours(entry.focusHours)} focus</span>
          </div>
          {entry.totalTasks > 0 ? (
            <>
              <div className="flex items-center justify-between gap-3 text-[10px] mt-2">
                <span className="text-[#776B88]">
                  {entry.completedTasks} of {entry.totalTasks} tasks complete · {entry.pendingTasks} pending ·{' '}
                  {entry.inReviewTasks} in review · {entry.inProgressTasks} in progress
                </span>
                <span className="font-extrabold text-[#7A58C1] shrink-0">
                  {entry.completionPercentage.toFixed(1)}%
                </span>
              </div>
              <div
                className="h-2 rounded-full bg-white overflow-hidden mt-1.5"
                role="img"
                aria-label={`${entry.label}: ${entry.completionPercentage.toFixed(1)} percent of tasks completed`}
              >
                <div
                  className="h-full rounded-full bg-[#9B7EDB]"
                  style={{ width: `${entry.completionPercentage}%` }}
                />
              </div>
            </>
          ) : (
            <p className="text-[10px] text-[#776B88] mt-1.5">No tasks assigned to this subject.</p>
          )}
        </div>
      ))}
    </div>
  )
}

function MemberContributions({ participants, totalFocusHours }) {
  if (participants.members.length === 0) {
    return <p className="text-xs text-[#776B88]">No active participants are available.</p>
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-xs">
        <thead>
          <tr className="border-b border-[#E8E0F2] text-[10px] uppercase tracking-wider text-[#776B88]">
            <th className="py-2 pr-3 font-bold">Active member</th>
            <th className="py-2 px-2 font-bold">Focus</th>
            <th className="py-2 px-2 font-bold">Assigned</th>
            <th className="py-2 px-2 font-bold">Assigned complete</th>
            <th className="py-2 px-2 font-bold">Pending / in review / in progress</th>
            <th className="py-2 pl-2 font-bold">Completed by member</th>
          </tr>
        </thead>
        <tbody>
          {participants.members.map((member) => {
            const focusShare = totalFocusHours > 0
              ? (member.focusHours / totalFocusHours) * 100
              : 0
            return (
              <tr key={member.userId} className="border-b border-[#F0EAF6] last:border-0">
                <td className="py-3 pr-3">
                  <p className="font-bold text-[#493A63]">{member.name}</p>
                  <p className="text-[10px] text-[#776B88]">{focusShare.toFixed(1)}% of group focus</p>
                </td>
                <td className="py-3 px-2 font-semibold text-[#493A63]">{formatHours(member.focusHours)}</td>
                <td className="py-3 px-2 text-[#493A63]">{member.tasks.assigned}</td>
                <td className="py-3 px-2 text-[#493A63]">
                  {member.tasks.completedAssigned} · {member.tasks.completionPercentage.toFixed(1)}%
                </td>
                <td className="py-3 px-2 text-[#776B88]">
                  {member.tasks.pendingAssigned} / {member.tasks.inReviewAssigned} / {member.tasks.inProgressAssigned}
                </td>
                <td className="py-3 pl-2 font-semibold text-[#493A63]">{member.tasks.completedByMember}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function GroupAnalyticsPanel({ groupId }) {
  const [range, setRange] = useState('7d')
  const [weekStart] = useState(getCurrentUtcWeekStart)
  const [snapshot, setSnapshot] = useState(null)
  const [snapshotKey, setSnapshotKey] = useState('')
  const [failure, setFailure] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const requestKey = `${groupId}:${range}:${weekStart}:${requestVersion}`
  const isLoaded = snapshotKey === requestKey
  const currentFailure = failure?.key === requestKey ? failure.message : ''

  useEffect(() => {
    let cancelled = false

    Promise.all([
      analyticsService.getGroupAnalytics(groupId, range),
      analyticsService.getWeeklyAnalytics(weekStart, groupId),
    ])
      .then(([groupResponse, weeklyResponse]) => {
        if (cancelled) return
        const groupAnalytics = groupResponse.data?.data
        const weekly = weeklyResponse.data?.data
        if (
          !groupAnalytics?.group ||
          String(groupAnalytics.group.id) !== String(groupId) ||
          !groupAnalytics?.focus ||
          !Array.isArray(groupAnalytics.focus.dailyStudyActivity) ||
          !groupAnalytics?.participants ||
          !Array.isArray(groupAnalytics.participants.members) ||
          !groupAnalytics?.tasks ||
          !Array.isArray(groupAnalytics.tasks.subjectProgress) ||
          !groupAnalytics.tasks.unassignedSubject ||
          weekly?.scope?.type !== 'group' ||
          String(weekly.scope.groupId) !== String(groupId) ||
          !Array.isArray(weekly.dailyBreakdown) ||
          !weekly.totals ||
          !weekly.averages
        ) {
          throw new Error('The group analytics response was incomplete.')
        }

        setSnapshot({ group: groupAnalytics, weekly })
        setSnapshotKey(requestKey)
      })
      .catch((error) => {
        if (cancelled) return
        setFailure({
          key: requestKey,
          message: error.response?.data?.message || error.message || 'Unable to load group analytics.',
        })
      })

    return () => {
      cancelled = true
    }
  }, [groupId, range, weekStart, requestVersion, requestKey])

  const retry = () => setRequestVersion((version) => version + 1)
  const isLoading = !isLoaded && !currentFailure

  return (
    <section className="card-soft p-5 md:p-6 bg-white border-[#E8E0F2] space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl" aria-hidden="true">📊</span>
            <h2 className="text-lg font-bold text-[#493A63]">Group Analytics</h2>
          </div>
          <p className="text-xs text-[#776B88] mt-1">
            {isLoaded && snapshot
              ? snapshot.group.group.name
              : 'Group study, tasks, and member contributions.'}
            {' '}Focus sessions are attributed to their UTC start date.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="Group analytics date range">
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
        <div className="space-y-5" aria-live="polite" aria-label="Loading group analytics">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 4 }, (_, index) => (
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
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard
              label="Group focus time"
              value={formatHours(snapshot.group.focus.totalHours)}
              detail={`Selected range: ${RANGE_OPTIONS.find((option) => option.value === range)?.label}`}
              icon="⏱️"
              tone="to-[#F3ECFE]"
            />
            <MetricCard
              label="Average daily focus"
              value={formatHours(snapshot.group.focus.averageDailyHours)}
              detail="UTC calendar-day average"
              icon="📅"
              tone="to-[#FCF9EE]"
            />
            <MetricCard
              label="Active participants"
              value={snapshot.group.participants.activeCount}
              detail="Current active group members"
              icon="👥"
              tone="to-[#EBF7EE]"
            />
            <MetricCard
              label="Task completion"
              value={`${snapshot.group.tasks.completionPercentage.toFixed(1)}%`}
              detail={`${snapshot.group.tasks.completed} of ${snapshot.group.tasks.total} tasks complete`}
              icon="✅"
              tone="to-[#FDF5F1]"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-[#493A63]">Daily group study activity</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Focus hours and active participants per UTC start date
                  {range === 'all' && snapshot.group.focus.dailyStudyActivity.length > 90
                    ? ' · latest 90 dates shown'
                    : ''}
                </p>
              </div>
              <ActivityBars
                rows={
                  range === 'all'
                    ? snapshot.group.focus.dailyStudyActivity.slice(-90)
                    : snapshot.group.focus.dailyStudyActivity
                }
                showParticipants
                emptyMessage="No group focus time recorded in this period."
              />
            </div>

            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-[#493A63]">Weekly activity and completions</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Week of {formatUtcDate(snapshot.weekly.weekStart)} (Monday UTC)
                </p>
              </div>
              <ActivityBars
                rows={snapshot.weekly.dailyBreakdown}
                showCompletedTasks
                emptyMessage="No group focus or completed tasks recorded this week."
              />
              <p className="text-[10px] text-[#776B88] mt-2">
                Week total: {formatHours(snapshot.weekly.totals.focusHours)} focus ·{' '}
                {snapshot.weekly.totals.completedTasks} completed tasks ·{' '}
                {formatHours(snapshot.weekly.averages.dailyFocusHours)} average focus per elapsed day
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-4">
                <h3 className="text-sm font-bold text-[#493A63]">Current task status</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Current snapshot, not restricted by the selected focus date range.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  ['Total', snapshot.group.tasks.total],
                  ['Completed', snapshot.group.tasks.completed],
                  ['Pending', snapshot.group.tasks.pending],
                  ['In review', snapshot.group.tasks.inReview],
                  ['In progress', snapshot.group.tasks.inProgress],
                ].map(([label, value]) => (
                  <div key={label} className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
                    <p className="text-[10px] font-bold uppercase text-[#776B88]">{label}</p>
                    <p className="text-lg font-extrabold text-[#493A63] mt-1">{value}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
              <div className="mb-4">
                <h3 className="text-sm font-bold text-[#493A63]">Subject-wise focus and task progress</h3>
                <p className="text-[10px] text-[#776B88] mt-1">
                  Task statuses are shown separately: Pending (To Do), In Progress, In Review, and Completed.
                </p>
              </div>
              <SubjectProgress tasks={snapshot.group.tasks} />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white border border-[#E8E0F2]">
            <div className="mb-4">
              <h3 className="text-sm font-bold text-[#493A63]">Individual member contributions</h3>
              <p className="text-[10px] text-[#776B88] mt-1">
                Focus is range-filtered. Assigned-task counts are current; completed by member is separate from assignment.
              </p>
            </div>
            <MemberContributions
              participants={snapshot.group.participants}
              totalFocusHours={snapshot.group.focus.totalHours}
            />
          </div>

          <p className="text-[10px] leading-relaxed text-[#776B88] border-t border-[#E8E0F2] pt-3">
            Group focus includes only group-linked focus sessions from active members; interrupted sessions count as
            partial time, while abandoned sessions and breaks are excluded. Group tasks use the backend's active-member
            eligibility rules. Member “assigned” statistics count tasks assigned to that member; “completed by member”
            counts eligible tasks they completed regardless of assignee. Subject and task status values are current
            snapshots and are not restricted by the focus date range.
          </p>
        </>
      ) : (
        <p className="text-xs text-[#776B88]">No group analytics are available.</p>
      )}
    </section>
  )
}
