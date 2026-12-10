import { useState, useEffect } from 'react'
import { useAuth } from '../hooks/useAuth'
import { useApp } from '../context/AppContext'
import api from '../services/api'
import focusService from '../services/focusService'
import AvatarPicker from '../components/three/avatars/AvatarPicker'

const formatMinutes = (seconds = 0) => {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export default function Profile() {
  const { user } = useAuth()
  const { avatarConfig } = useApp()
  const [showPickerModal, setShowPickerModal] = useState(false)
  const [departmentOverride, setDepartmentOverride] = useState(null)
  const [semesterOverride, setSemesterOverride] = useState(null)
  const [saving, setSaving] = useState(false)
  const [focusStats, setFocusStats] = useState(null)
  const [groupCount, setGroupCount] = useState(null)
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsError, setStatsError] = useState('')

  const department = departmentOverride ?? user?.department ?? ''
  const semester = semesterOverride ?? user?.semester ?? ''

  useEffect(() => {
    let cancelled = false

    const loadStats = async () => {
      setStatsLoading(true)
      setStatsError('')
      const [focusResult, groupsResult] = await Promise.allSettled([
        focusService.getFocusStats(),
        api.get('/groups/me'),
      ])

      if (cancelled) return
      const errors = []
      if (focusResult.status === 'fulfilled') {
        setFocusStats(focusResult.value.data?.data || null)
      } else {
        errors.push('focus statistics')
      }
      if (groupsResult.status === 'fulfilled') {
        setGroupCount((groupsResult.value.data?.data || []).length)
      } else {
        errors.push('groups')
      }
      if (errors.length) setStatsError(`Unable to load ${errors.join(' and ')}.`)
      setStatsLoading(false)
    }

    loadStats()
    return () => {
      cancelled = true
    }
  }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.put('/users/profile', { department, semester })
      alert('Profile updated successfully!')
    } catch (error) {
      console.error('Failed to update profile', error)
      alert('Failed to update profile')
    } finally {
      setSaving(false)
    }
  }

  const studentName = user?.name || 'Student'

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Student Room Header */}
      <div className="card-soft p-6 md:p-8 bg-white border-[#E8E0F2]">
        <div className="flex flex-col md:flex-row items-center gap-6">
          {/* Avatar Preview Card */}
          <div className="relative group">
            <div
              className="w-24 h-24 rounded-3xl flex items-center justify-center text-4xl shadow-md border-2 border-[#E8E0F2] transition-transform group-hover:scale-105"
              style={{ backgroundColor: avatarConfig?.outfitColor || '#9B7EDB' }}
            >
              <span className="text-white font-extrabold">{studentName[0]}</span>
            </div>
            <button
              onClick={() => setShowPickerModal(true)}
              className="absolute -bottom-2 -right-2 px-2.5 py-1 rounded-xl bg-white border border-[#E8E0F2] text-[10px] font-bold text-[#493A63] shadow-xs hover:bg-[#E9DFFF]"
            >
              ✏️ Edit
            </button>
          </div>

          {/* Bio Info */}
          <div className="flex-1 text-center md:text-left space-y-1">
            <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[#E9DFFF] text-[#493A63] text-xs font-bold border border-[#C9B8E8] mb-1">
              <span>🎓</span>
              <span>CAMPUS STUDENT</span>
            </div>
            <h1 className="text-2xl font-extrabold text-[#493A63] tracking-tight">{studentName}</h1>
            <p className="text-xs font-semibold text-[#776B88]">
              {[department, semester ? `Semester ${semester}` : ''].filter(Boolean).join(' • ') || 'Academic details not added'}
            </p>
            <div className="pt-2 flex flex-wrap gap-2 justify-center md:justify-start">
              <span className="px-2.5 py-1 rounded-xl bg-[#F8F5FF] text-[#493A63] border border-[#E8E0F2] text-xs font-bold">
                🎧 Headphones: {avatarConfig?.accessory || 'Not selected'}
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-[#F3ECFE] text-[#493A63] border border-[#C9B8E8] text-xs font-bold">
                ✨ Outfit: {avatarConfig?.outfitStyle || 'Not selected'}
              </span>
            </div>
          </div>

          <button
            onClick={() => setShowPickerModal(true)}
            className="px-5 py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs transition-all flex items-center gap-2"
          >
            <span>🎨</span>
            <span>Customize Avatar</span>
          </button>
        </div>
      </div>

      {/* Stats Section */}
      {statsError && (
        <p role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700">
          {statsError}
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card-soft p-5 bg-gradient-to-br from-white to-[#F3ECFE] border-[#E8E0F2]">
          <p className="text-xs font-bold uppercase tracking-wider text-[#9B7EDB] mb-1">Focus Time This Month</p>
          <p className="text-2xl font-extrabold text-[#493A63]">
            {statsLoading ? 'Loading…' : focusStats ? formatMinutes(focusStats.monthlySeconds) : 'Unavailable'}
          </p>
          <p className="text-[11px] text-[#776B88] mt-1">Recorded focus time this month</p>
        </div>

        <div className="card-soft p-5 bg-gradient-to-br from-white to-[#FCF9EE] border-[#F6EBD0]">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-700 mb-1">Focus Streak</p>
          <p className="text-2xl font-extrabold text-[#493A63]">
            {statsLoading ? 'Loading…' : focusStats ? `${focusStats.currentStreak} Days` : 'Unavailable'}
          </p>
          <p className="text-[11px] text-[#776B88] mt-1">
            {focusStats ? `Longest streak: ${focusStats.longestStreak} days` : 'Based on completed focus sessions'}
          </p>
        </div>

        <div className="card-soft p-5 bg-gradient-to-br from-white to-[#F2F7F3] border-[#D9E8DC]">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 mb-1">Groups Joined</p>
          <p className="text-2xl font-extrabold text-[#493A63]">
            {statsLoading ? 'Loading…' : groupCount !== null ? `${groupCount} ${groupCount === 1 ? 'Group' : 'Groups'}` : 'Unavailable'}
          </p>
          <p className="text-[11px] text-[#776B88] mt-1">Groups you currently belong to</p>
        </div>
      </div>

      {/* Academic Preferences & Bio Form */}
      <div className="card-soft p-6 bg-white border-[#E8E0F2]">
        <h3 className="text-sm font-bold text-[#493A63] uppercase tracking-wider mb-4 pb-2 border-b border-[#E8E0F2]">
          Academic Preferences
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">
              Major / Department
            </label>
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartmentOverride(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">
              Current Semester
            </label>
            <input
              type="number"
              value={semester}
              onChange={(e) => setSemesterOverride(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
            />
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs transition-all disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Avatar Picker Modal Overlay */}
      {showPickerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#493A63]/30 backdrop-blur-sm">
          <div className="w-full max-w-xl">
            <AvatarPicker onClose={() => setShowPickerModal(false)} />
          </div>
        </div>
      )}
    </div>
  )
}

