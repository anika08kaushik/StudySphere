import { useEffect, useState } from 'react'
import Avatar from '../../../components/ui/Avatar'
import analyticsService from '../../../services/analyticsService'

export default function Overview({ group, groupId, members = [] }) {
  const [snapshot, setSnapshot] = useState(null)
  const [snapshotKey, setSnapshotKey] = useState('')
  const [failure, setFailure] = useState(null)
  const [retryCount, setRetryCount] = useState(0)
  const requestKey = `${groupId}:${retryCount}`
  const isLoaded = snapshotKey === requestKey
  const currentFailure = failure?.key === requestKey ? failure.message : ''

  useEffect(() => {
    let cancelled = false

    analyticsService.getGroupAnalytics(groupId, '7d')
      .then((response) => {
        if (cancelled) return
        const data = response.data?.data
        if (
          !data?.group ||
          String(data.group.id) !== String(groupId) ||
          !data?.focus ||
          !data?.participants ||
          !data?.tasks
        ) {
          throw new Error('The group analytics response was incomplete.')
        }
        setSnapshot(data)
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
  }, [groupId, requestKey])

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-6">
        <div className="card-soft p-6 bg-white border-[#E8E0F2]">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#776B88] mb-2">About Group</h2>
          <p className="text-sm font-semibold text-[#493A63]">{group.description}</p>
        </div>

        <div className="card-soft p-6 bg-white border-[#E8E0F2]">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#776B88]">Group snapshot</h2>
              <p className="text-[10px] text-[#776B88] mt-1">Real analytics for the last 7 days; task status is current.</p>
            </div>
            {isLoaded && snapshot && (
              <span className="text-[10px] font-bold text-[#493A63] bg-[#E9DFFF] px-2.5 py-1 rounded-full border border-[#C9B8E8]">
                {snapshot.participants.activeCount} active
              </span>
            )}
          </div>
          {!isLoaded && !currentFailure ? (
            <div className="grid grid-cols-2 gap-3" aria-live="polite" aria-label="Loading group snapshot">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="h-16 rounded-xl bg-[#F3ECFE] animate-pulse" />
              ))}
            </div>
          ) : currentFailure ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-semibold text-rose-700">⚠ {currentFailure}</p>
              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="text-xs font-bold text-rose-700 underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : snapshot ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
                <p className="text-[#776B88]">Group focus time</p>
                <p className="font-extrabold text-[#493A63] mt-1">{Number(snapshot.focus.totalHours).toFixed(2)} h</p>
              </div>
              <div className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
                <p className="text-[#776B88]">Tasks completed</p>
                <p className="font-extrabold text-[#493A63] mt-1">
                  {snapshot.tasks.completed} / {snapshot.tasks.total}
                  <span className="font-semibold text-[#776B88]"> · {snapshot.tasks.completionPercentage.toFixed(1)}%</span>
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
                <p className="text-[#776B88]">Average daily focus</p>
                <p className="font-extrabold text-[#493A63] mt-1">{Number(snapshot.focus.averageDailyHours).toFixed(2)} h</p>
              </div>
              <div className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2]">
                <p className="text-[#776B88]">Current task status</p>
                <p className="font-semibold text-[#493A63] mt-1">
                  {snapshot.tasks.pending} pending · {snapshot.tasks.inProgress} in progress
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#776B88]">No group analytics are available.</p>
          )}
        </div>
      </div>

      <div className="space-y-6">
        <div className="card-soft p-6 bg-white border-[#E8E0F2]">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#776B88] mb-4">
            Active members ({members.length})
          </h2>
          {members.length ? (
            <div className="space-y-3">
              {members.map((member) => (
                <div key={member.id} className="flex items-center gap-3">
                  <Avatar name={member.name} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#493A63]">{member.name}</p>
                    <p className="text-[11px] text-[#776B88] truncate">
                      {(member.skills || []).slice(0, 2).join(', ') || 'Study group member'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#776B88]">No active members are available.</p>
          )}
        </div>
      </div>
    </div>
  )
}

