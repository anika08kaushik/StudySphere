import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import api from '../services/api'
import taskService from '../services/taskService'
import focusService from '../services/focusService'
import PersonalAnalyticsPanel from '../components/analytics/PersonalAnalyticsPanel'
import FocusReportPanel from '../components/focus/FocusReportPanel'

const formatMinutes = (seconds) => {
  const mins = Math.round((seconds || 0) / 60)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  return `${h}h ${mins % 60}m`
}

export default function Dashboard() {
  const { user } = useAuth()
  const userName = user?.name?.split(' ')[0] || 'Student'

  const [focusStats, setFocusStats] = useState(null)
  const [tasks, setTasks] = useState([])
  const [groupCount, setGroupCount] = useState(null)
  const [dLoading, setDLoading] = useState(true)
  const [loadErrors, setLoadErrors] = useState({})
  const [currentTime, setCurrentTime] = useState(null)

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      setDLoading(true)
      setLoadErrors({})
      try {
        const [statsRes, tasksRes, groupsRes] = await Promise.allSettled([
          focusService.getFocusStats(),
          taskService.getTasks(),
          api.get('/groups/me'),
        ])

        if (cancelled) return

        setCurrentTime(Date.now())
        const errors = {}
        if (statsRes.status === 'fulfilled') setFocusStats(statsRes.value.data?.data || null)
        else errors.focus = 'Unable to load focus statistics.'
        if (tasksRes.status === 'fulfilled') setTasks(tasksRes.value.data?.data || [])
        else errors.tasks = 'Unable to load your tasks.'
        if (groupsRes.status === 'fulfilled') setGroupCount((groupsRes.value.data?.data || []).length)
        else errors.groups = 'Unable to load your groups.'
        setLoadErrors(errors)
      } finally {
        if (!cancelled) setDLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  const pendingTasks = tasks.filter((t) => t.status !== 'COMPLETED')
  const upcomingDeadlines = pendingTasks
    .filter((t) => currentTime !== null && t.deadline && new Date(t.deadline).getTime() >= currentTime - 3 * 24 * 60 * 60 * 1000)
    .sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
    .slice(0, 5)
  const hasLoadError = Object.keys(loadErrors).length > 0

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Welcome Header */}
      <div className="card-soft p-6 md:p-8 bg-gradient-to-r from-[#F3ECFE] via-white to-[#FDF5F1] border-[#E8E0F2]">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#E9DFFF] text-[#493A63] text-xs font-bold mb-3 border border-[#C9B8E8]">
              <span>✨</span>
              <span>WELCOME TO STUDYSPHERE CAMPUS</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-[#493A63] tracking-tight">
              Welcome back, {userName}
            </h1>
            <p className="text-sm md:text-base text-[#776B88] mt-1">
              Where do you want to study today? Choose a location on campus.
            </p>
          </div>
          <Link
            to="/focus"
            className="px-6 py-3 rounded-2xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-sm shadow-md transition-all flex items-center gap-2 hover:scale-105 active:scale-95"
          >
            <span>📚</span>
            <span>Enter Virtual Library →</span>
          </Link>
        </div>
      </div>

      {/* Spatial Campus Map Card */}
      <div className="card-soft p-6 bg-white border-[#E8E0F2]">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <span className="text-xl">🏫</span>
            <h2 className="text-lg font-bold text-[#493A63]">DIGITAL CAMPUS MAP</h2>
          </div>
          <span className="text-xs text-[#776B88] font-medium">Explore study spaces and groups</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Virtual Library Card */}
          <Link
            to="/focus"
            className="group card-purple-tint p-5 hover:border-[#9B7EDB] transition-all flex flex-col justify-between h-48 relative overflow-hidden"
          >
            <div className="absolute top-0 right-0 transform translate-x-2 -translate-y-2 opacity-20 text-7xl select-none">
              📚
            </div>
            <div>
              <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center text-xl shadow-xs mb-3 group-hover:scale-110 transition-transform">
                📚
              </div>
              <h3 className="text-base font-bold text-[#493A63]">Virtual Library</h3>
              <p className="text-xs text-[#776B88] mt-1">
                Choose a desk and start a focused study session.
              </p>
            </div>
            <div className="flex items-center justify-between text-xs font-semibold text-[#9B7EDB] pt-2 border-t border-[#E8E0F2]/50">
              <span>Open the study space</span>
              <span className="group-hover:translate-x-1 transition-transform">Enter →</span>
            </div>
          </Link>

          {/* Study Community Card */}
          <Link
            to="/groups"
            className="group card-peach-tint p-5 hover:border-[#F4C9B4] transition-all flex flex-col justify-between h-48 relative overflow-hidden"
          >
            <div className="absolute top-0 right-0 transform translate-x-2 -translate-y-2 opacity-20 text-7xl select-none">
              👥
            </div>
            <div>
              <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center text-xl shadow-xs mb-3 group-hover:scale-110 transition-transform">
                👥
              </div>
              <h3 className="text-base font-bold text-[#493A63]">Study Community</h3>
              <p className="text-xs text-[#776B88] mt-1">
                Group study rooms, shared task boards, and peer collaboration.
              </p>
            </div>
            <div className="flex items-center justify-between text-xs font-semibold text-[#E58C6B] pt-2 border-t border-[#F8DCD0]/50">
              <span>
                {groupCount !== null
                  ? `${groupCount} group${groupCount === 1 ? '' : 's'}`
                  : dLoading
                    ? 'Loading groups…'
                    : 'Groups unavailable'}
              </span>
              <span className="group-hover:translate-x-1 transition-transform">Explore →</span>
            </div>
          </Link>

          {/* Student Lounge Card */}
          <Link
            to="/chat"
            className="group card-sage-tint p-5 hover:border-[#BFD8C0] transition-all flex flex-col justify-between h-48 relative overflow-hidden"
          >
            <div className="absolute top-0 right-0 transform translate-x-2 -translate-y-2 opacity-20 text-7xl select-none">
              💬
            </div>
            <div>
              <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center text-xl shadow-xs mb-3 group-hover:scale-110 transition-transform">
                💬
              </div>
              <h3 className="text-base font-bold text-[#493A63]">Student Lounge</h3>
              <p className="text-xs text-[#776B88] mt-1">
                Live presence chat room to relax, ask questions, and chat with peers.
              </p>
            </div>
            <div className="flex items-center justify-between text-xs font-semibold text-[#5B8F62] pt-2 border-t border-[#D9E8DC]/50">
              <span>Start a conversation</span>
              <span className="group-hover:translate-x-1 transition-transform">Join Lounge →</span>
            </div>
          </Link>
        </div>
      </div>

      {/* Your Study Life Stats (real data from focus + task APIs) */}
      <div>
        <h2 className="text-xs font-bold text-[#776B88] uppercase tracking-wider mb-3">
          YOUR STUDY LIFE
        </h2>
        {hasLoadError && (
          <div className="card-soft p-4 bg-rose-50 border-rose-200 text-xs font-semibold text-rose-700 mb-4">
            ⚠ Some study data could not be loaded. Individual cards show where data is unavailable.
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className={`card-soft p-5 flex items-center gap-4 bg-gradient-to-br from-white to-[#FCF9EE] border-[#F6EBD0] ${dLoading ? 'animate-pulse' : ''}`}>
            <div className="w-12 h-12 rounded-2xl bg-[#F6D98B]/30 flex items-center justify-center text-2xl">
              🔥
            </div>
            <div>
              <p className="text-2xl font-extrabold text-[#493A63]">
                {focusStats
                  ? `${focusStats.currentStreak} Days`
                  : dLoading
                    ? 'Loading…'
                    : loadErrors.focus
                      ? 'Unavailable'
                      : '0 Days'}
              </p>
              <p className="text-xs text-[#776B88] font-medium">Active Focus Streak</p>
            </div>
          </div>

          <div className={`card-soft p-5 flex items-center gap-4 bg-gradient-to-br from-white to-[#F3ECFE] border-[#E8E0F2] ${dLoading ? 'animate-pulse' : ''}`}>
            <div className="w-12 h-12 rounded-2xl bg-[#E9DFFF] flex items-center justify-center text-2xl">
              ⏱️
            </div>
            <div>
              <p className="text-2xl font-extrabold text-[#493A63]">
                {focusStats
                  ? formatMinutes(focusStats.todaySeconds)
                  : dLoading
                    ? 'Loading…'
                    : loadErrors.focus
                      ? 'Unavailable'
                      : '0m'}
              </p>
              <p className="text-xs text-[#776B88] font-medium">Total Focus Today</p>
            </div>
          </div>

          <div className={`card-soft p-5 flex items-center gap-4 bg-gradient-to-br from-white to-[#FDF5F1] border-[#F8DCD0] ${dLoading ? 'animate-pulse' : ''}`}>
            <div className="w-12 h-12 rounded-2xl bg-[#F4C9B4]/30 flex items-center justify-center text-2xl">
              👥
            </div>
            <div>
              <p className="text-2xl font-extrabold text-[#493A63]">
                {groupCount !== null
                  ? `${groupCount} Group${groupCount === 1 ? '' : 's'}`
                  : dLoading
                    ? 'Loading…'
                    : 'Unavailable'}
              </p>
              <p className="text-xs text-[#776B88] font-medium">Study Communities</p>
            </div>
          </div>
        </div>
      </div>

      <PersonalAnalyticsPanel />

      {/* Continue Studying & Campus Board Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Continue Studying Card */}
        <div className="card-soft p-6 bg-white border-[#E8E0F2] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-[#9B7EDB]">
                CONTINUE STUDYING
              </span>
            </div>
            <h3 className="text-lg font-bold text-[#493A63]">📚 Virtual Library</h3>
            <p className="text-xs text-[#776B88] mt-1 mb-4">
              Open the study space to start or resume a focus session.
            </p>

            <p className="text-xs text-[#776B88] p-3.5 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2] mb-4">
              Choose a desk and invite your group to study together.
            </p>
          </div>

          <Link
            to="/focus"
            className="w-full py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-sm text-center shadow-xs transition-colors flex items-center justify-center gap-2"
          >
            <span>Enter Room</span>
            <span>→</span>
          </Link>
        </div>

        {/* Real pending tasks & upcoming deadlines from the task backend */}
        <div className="card-soft p-6 bg-white border-[#E8E0F2]">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#776B88]">
              📌 PENDING TASKS & DEADLINES
            </h3>
            <Link to="/tasks" className="text-xs text-[#9B7EDB] font-semibold cursor-pointer hover:underline">
              {dLoading ? 'Loading' : loadErrors.tasks ? 'Unavailable' : `${pendingTasks.length} pending`} · View all
            </Link>
          </div>

          {dLoading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="p-3 rounded-xl bg-[#F8F5FF] border border-[#E8E0F2] animate-pulse">
                  <div className="h-3 w-2/3 bg-[#E8E0F2] rounded" />
                  <div className="h-2.5 w-1/3 bg-[#F3ECFE] rounded mt-2" />
                </div>
              ))}
            </div>
          ) : loadErrors.tasks ? (
            <div role="alert" className="p-6 text-center text-xs font-semibold text-rose-700">
              {loadErrors.tasks}
            </div>
          ) : pendingTasks.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-3xl mb-2">🎉</p>
              <p className="text-xs font-bold text-[#493A63]">
                {tasks.length === 0 ? 'No tasks yet' : 'No pending tasks'}
              </p>
              <p className="text-xs text-[#776B88] mt-0.5">Manage tasks on your task board.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {upcomingDeadlines.map((task) => (
                <div key={task._id} className="p-3 rounded-xl bg-[#FDF5F1] border border-[#F8DCD0] flex items-start gap-3">
                  <span className="text-lg shrink-0">
                    {task.priority === 'HIGH' ? '🔥' : task.priority === 'MEDIUM' ? '⚡' : '🌱'}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#493A63] truncate">{task.title}</p>
                    <p className="text-[11px] text-[#776B88] mt-0.5">
                      {task.deadline
                        ? `Due ${new Date(task.deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
                        : 'No deadline'}
                      {task.status && ` ‧ ${task.status.replace('_', ' ')}`}
                    </p>
                  </div>
                </div>
              ))}
              {upcomingDeadlines.length < pendingTasks.length && (
                <p className="text-[11px] font-semibold text-[#776B88] text-center">
                  + {pendingTasks.length - upcomingDeadlines.length} more on the Kanban board
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Phase 8: full focus reports (history, trends, CSV export) */}
      <FocusReportPanel />
    </div>
  )
}
