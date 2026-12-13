import { useState, useEffect, useMemo, useCallback } from 'react'
import calendarService from '../../services/calendarService'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const CATEGORIES = [
  { value: 'study', label: '📚 Study' },
  { value: 'deadline', label: '🔥 Deadline' },
  { value: 'meeting', label: '👥 Group Sync' },
  { value: 'personal', label: '🌿 Personal' },
  { value: 'other', label: '📌 Other' },
]

// Phase 10: customizable emoji moods the user picks per event
const EMOJI_OPTIONS = ['📚', '🔥', '👥', '💡', '🧠', '🎯', '☕', '🏃', '🎵', '✨', '🌊', '🌙', '🗒️', '🎉', '😴', '💪']

const CATEGORY_STYLES = {
  study: 'bg-indigo-100 text-indigo-800',
  deadline: 'bg-rose-100 text-rose-800',
  meeting: 'bg-amber-100 text-amber-800',
  personal: 'bg-emerald-100 text-emerald-800',
  other: 'bg-violet-100 text-violet-800',
}

function getFirstDayOfMonth(year, month) {
  return new Date(year, month, 1).getDay()
}

// Local calendar-day string (never toISOString: it shifts the date near midnight)
const localDateKey = (d = new Date()) => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const EMPTY_FORM = {
  title: '',
  description: '',
  date: localDateKey(),
  startTime: '',
  endTime: '',
  category: 'study',
  emoji: '📚',
  reminderMinutes: 0,
}

export default function Calendar() {
  const now = new Date()
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [categoryFilter, setCategoryFilter] = useState('ALL')
  const [currentMonth, setCurrentMonth] = useState(now.getMonth())
  const [currentYear, setCurrentYear] = useState(now.getFullYear())
  const [selectedDate, setSelectedDate] = useState(localDateKey(now))

  // Modal state: null | { mode: 'add' } | { mode: 'edit', event } | { mode: 'detail', event }
  const [modal, setModal] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const fetchEvents = useCallback(async () => {
    const res = await calendarService.getEvents()
    const loadedEvents = res.data?.data
    if (!Array.isArray(loadedEvents)) throw new Error('The events response was invalid.')
    return loadedEvents
  }, [])

  const loadEvents = async () => {
    setLoading(true)
    setError(null)
    try {
      setEvents(await fetchEvents())
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Unable to load your events.')
      console.warn('calendar load failed:', err?.message)
    } finally {
      setLoading(false)
    }
  }

  // Persistent events: load once (they survive refresh server-side)
  useEffect(() => {
    let cancelled = false
    const loadInitialEvents = async () => {
      try {
        const loadedEvents = await fetchEvents()
        if (!cancelled) {
          setEvents(loadedEvents)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.response?.data?.message || err.message || 'Unable to load your events.')
          console.warn('calendar load failed:', err?.message)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadInitialEvents()
    return () => {
      cancelled = true
    }
  }, [fetchEvents])

  const firstDay = getFirstDayOfMonth(currentYear, currentMonth)

  const changeMonth = (offset) => {
    const targetMonth = new Date(currentYear, currentMonth + offset, 1)
    setCurrentMonth(targetMonth.getMonth())
    setCurrentYear(targetMonth.getFullYear())
    setSelectedDate(localDateKey(targetMonth))
  }

  const monthName = new Date(currentYear, currentMonth).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
  })

  const visibleEvents = useMemo(
    () => events.filter((e) => categoryFilter === 'ALL' || e.category === categoryFilter),
    [events, categoryFilter]
  )

  const eventsOnDate = (dateKey) =>
    visibleEvents
      .filter((event) => event.date === dateKey)
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''))
  const selectedDateEvents = eventsOnDate(selectedDate)
  const selectedDateLabel = (() => {
    const [year, month, day] = selectedDate.split('-').map(Number)
    return new Date(year, month - 1, day).toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
  })()

  const openAdd = (date = null) => {
    setForm({ ...EMPTY_FORM, date: date || localDateKey() })
    setFormError('')
    setModal({ mode: 'add' })
  }

  const openEdit = (event) => {
    setForm({
      title: event.title,
      description: event.description || '',
      date: event.date,
      startTime: event.startTime || '',
      endTime: event.endTime || '',
      category: event.category,
      emoji: event.emoji || '📚',
      reminderMinutes: event.reminderMinutes || 0,
    })
    setFormError('')
    setModal({ mode: 'edit', event })
  }

  const openDetail = (event) => setModal({ mode: 'detail', event })

  const handleSubmit = async (e) => {
    e.preventDefault()
    const title = form.title.trim()
    if (!title) {
      setFormError('Please enter a title')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const payload = {
        title,
        description: form.description,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        category: form.category,
        emoji: form.emoji,
        reminderMinutes: Number(form.reminderMinutes) || 0,
      }
      if (modal?.mode === 'edit') {
        await calendarService.updateEvent(modal.event._id, payload)
      } else {
        await calendarService.createEvent(payload)
      }
      setModal(null)
      await loadEvents()
    } catch (err) {
      const msg = err?.response?.data?.message || 'Unable to save event'
      setFormError(msg)
      console.warn('calendar save failed:', msg)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (eventId) => {
    try {
      await calendarService.deleteEvent(eventId)
      setModal(null)
      await loadEvents()
    } catch (err) {
      console.warn('calendar delete failed:', err?.message)
    }
  }

  const updateForm = (key, value) => setForm((prev) => ({ ...prev, [key]: value }))

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header Bar */}
      <div className="card-soft p-6 bg-white border-[#E8E0F2] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl">📅</span>
            <h1 className="text-2xl font-extrabold text-[#493A63]">My Calendar</h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[#EBF7EE] text-emerald-700 border border-emerald-200">
              Saved ✕ Auto-persisted
            </span>
          </div>
          <p className="text-xs text-[#776B88] mt-1">
            Plan your study sessions, exams, and group deadlines - everything stays saved
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Category filter */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-bold text-xs focus:outline-none focus:border-[#9B7EDB] cursor-pointer"
          >
            <option value="ALL">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          <button
            onClick={() => openAdd(selectedDate)}
            className="px-5 py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-sm shadow-xs transition-all flex items-center gap-2 cursor-pointer"
          >
            <span>➕</span>
            <span>Add Event</span>
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 rounded-2xl p-4 text-xs font-bold flex items-center gap-2">
          <span>⚠️</span> {error}
        </div>
      )}

      {/* Monthly calendar and selected-date events */}
      <div className="card-soft border-[#E8E0F2] bg-white p-4 sm:p-6">
        {loading ? (
          <div className="space-y-3 py-20 text-center">
            <div className="text-3xl animate-bounce">📅</div>
            <p className="text-xs font-bold text-[#776B88]">Loading your saved events...</p>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,.8fr)]">
            <section aria-label="Monthly calendar" className="min-w-0">
              <div className="mb-5 flex items-center justify-between gap-3">
                <h2 className="text-xl font-extrabold text-[#493A63]">{monthName}</h2>
                <div className="flex items-center gap-1 rounded-xl bg-[#F3ECFE] p-1">
                  <button
                    type="button"
                    aria-label="Previous month"
                    onClick={() => changeMonth(-1)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-lg font-bold text-[#493A63] hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7655BC]"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    aria-label="Next month"
                    onClick={() => changeMonth(1)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-lg font-bold text-[#493A63] hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7655BC]"
                  >
                    →
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {DAYS.map((dayName) => (
                  <div key={dayName} className="pb-2 text-center text-[10px] font-extrabold uppercase tracking-wide text-[#776B88] sm:text-xs">
                    {dayName}
                  </div>
                ))}

                {Array.from({ length: 42 }, (_, index) => {
                  const date = new Date(currentYear, currentMonth, index - firstDay + 1)
                  const dateKey = localDateKey(date)
                  const dateEvents = eventsOnDate(dateKey)
                  const isCurrentMonth = date.getMonth() === currentMonth
                  const isToday = dateKey === localDateKey(now)
                  const isSelected = dateKey === selectedDate

                  return (
                    <button
                      key={dateKey}
                      type="button"
                      aria-label={`${date.toLocaleDateString('en-US', {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                        year: 'numeric',
                      })}${dateEvents.length ? `, ${dateEvents.length} event${dateEvents.length === 1 ? '' : 's'}` : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelectedDate(dateKey)
                        if (!isCurrentMonth) {
                          setCurrentMonth(date.getMonth())
                          setCurrentYear(date.getFullYear())
                        }
                      }}
                      className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#7655BC] sm:min-h-[76px] sm:text-base ${
                        isSelected
                          ? 'bg-[#7655BC] text-white shadow-md'
                          : isToday
                            ? 'bg-[#E9DFFF] text-[#493A63] ring-2 ring-inset ring-[#B7A0E2]'
                            : isCurrentMonth
                              ? 'bg-[#F8F5FF] text-[#493A63] hover:bg-[#EEE7F8]'
                              : 'bg-white text-[#B3AABD] hover:bg-[#F8F5FF]'
                      }`}
                    >
                      <span>{date.getDate()}</span>
                      <span className="flex h-2 items-center gap-0.5" aria-hidden="true">
                        {dateEvents.slice(0, 3).map((event) => (
                          <span
                            key={event._id}
                            className={`h-1.5 w-1.5 rounded-full ${
                              isSelected ? 'bg-white' : 'bg-[#62A88A]'
                            }`}
                          />
                        ))}
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>

            <aside className="flex min-w-0 flex-col border-t border-[#E8E0F2] pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[.12em] text-[#7655BC]">
                    Selected date
                  </p>
                  <h2 className="mt-1 text-lg font-extrabold leading-tight text-[#493A63] sm:text-xl">
                    {selectedDateLabel}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => openAdd(selectedDate)}
                  className="shrink-0 rounded-xl bg-[#7655BC] px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#6242A3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#493A63]"
                >
                  + Add Event
                </button>
              </div>

              <div className="mb-3 flex items-center justify-between border-b border-[#E8E0F2] pb-3">
                <h3 className="text-sm font-extrabold text-[#493A63]">
                  Events <span className="ml-1 text-[#776B88]">({selectedDateEvents.length})</span>
                </h3>
                {categoryFilter !== 'ALL' && (
                  <span className="rounded-full bg-[#E9DFFF] px-2.5 py-1 text-[10px] font-bold text-[#6242A3]">
                    {CATEGORIES.find((category) => category.value === categoryFilter)?.label}
                  </span>
                )}
              </div>

              <div className="flex-1 space-y-3 lg:max-h-[510px] lg:overflow-y-auto lg:pr-1">
                {selectedDateEvents.length === 0 ? (
                  <div className="rounded-2xl bg-[#F3ECFE] px-4 py-8 text-center">
                    <p className="text-2xl" aria-hidden="true">🗓️</p>
                    <p className="mt-2 text-sm font-bold text-[#493A63]">Nothing planned yet</p>
                    <p className="mt-1 text-xs text-[#776B88]">
                      Add an event for this date to see it here.
                    </p>
                  </div>
                ) : (
                  selectedDateEvents.map((event) => (
                    <button
                      key={event._id}
                      type="button"
                      onClick={() => openDetail(event)}
                      className="w-full rounded-2xl bg-[#F8F5FF] p-4 text-left transition hover:bg-[#F0EAF8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7655BC]"
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-xl shadow-sm">
                          {event.emoji || '📚'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-extrabold text-[#493A63]">{event.title}</p>
                          <p className="mt-1 text-xs font-semibold text-[#6242A3]">
                            {event.startTime || 'Time not set'}
                            {event.endTime ? ` – ${event.endTime}` : ''}
                          </p>
                          {event.description && (
                            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#776B88]">
                              {event.description}
                            </p>
                          )}
                          <span className={`mt-2 inline-flex rounded-full px-2 py-1 text-[10px] font-bold ${
                            CATEGORY_STYLES[event.category] || CATEGORY_STYLES.other
                          }`}>
                            {event.category || 'other'}
                          </span>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="mt-5 border-t border-[#E8E0F2] pt-4">
                <p className="text-xs leading-relaxed text-[#776B88]">
                  {selectedDateEvents.length
                    ? `${selectedDateEvents.length} event${selectedDateEvents.length === 1 ? '' : 's'} scheduled for this day.`
                    : 'Choose another date or add an event to plan your day.'}
                </p>
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Add/Edit Modal (full persist + emoji mood) */}
      {(modal?.mode === 'add' || modal?.mode === 'edit') && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#493A63]/30 backdrop-blur-sm">
          <div className="card-soft p-6 bg-white border-[#E8E0F2] max-w-md w-full shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E0F2]">
              <h2 className="text-base font-bold text-[#493A63]">
                {modal.mode === 'edit' ? '✏️ Edit Event' : 'Add Campus Event'}
              </h2>
              <button onClick={() => setModal(null)} className="text-[#776B88] font-bold cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="py-4 space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Event Title</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => updateForm('title', e.target.value)}
                  placeholder="e.g. Midterm Physics Study Session"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Details / Description</label>
                <textarea
                  value={form.description}
                  onChange={(e) => updateForm('description', e.target.value)}
                  rows={2}
                  placeholder="Chapters to cover, room, bring your laptop..."
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                />
              </div>

              {/* Emoji mood picker (Phase 10: fully customizable) */}
              <div>
                <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Mood / Emoji</label>
                <div className="grid grid-cols-8 gap-1.5">
                  {EMOJI_OPTIONS.map((emo) => (
                    <button
                      key={emo}
                      type="button"
                      onClick={() => updateForm('emoji', emo)}
                      className={`py-1.5 rounded-lg text-base cursor-pointer transition-all border ${
                        form.emoji === emo
                          ? 'bg-[#E9DFFF] border-[#9B7EDB] scale-110'
                          : 'bg-[#F8F5FF] border-[#E8E0F2] hover:bg-[#F3ECFE]'
                      }`}
                    >
                      {emo}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => updateForm('category', e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Reminder</label>
                  <select
                    value={form.reminderMinutes}
                    onChange={(e) => updateForm('reminderMinutes', e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                  >
                    <option value="0">None</option>
                    <option value="10">10 min before</option>
                    <option value="30">30 min before</option>
                    <option value="60">1 hour before</option>
                    <option value="1440">1 day before</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Date</label>
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => updateForm('date', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">Start</label>
                  <input
                    type="time"
                    value={form.startTime}
                    onChange={(e) => updateForm('startTime', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">End</label>
                  <input
                    type="time"
                    value={form.endTime}
                    onChange={(e) => updateForm('endTime', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                  />
                </div>
              </div>

              {formError && (
                <p className="text-[11px] font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="px-4 py-2 rounded-xl border border-[#E8E0F2] text-xs font-bold text-[#776B88] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : modal.mode === 'edit' ? 'Update Event' : 'Save Event'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Modal - all persisted fields, visible on click */}
      {modal?.mode === 'detail' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#493A63]/30 backdrop-blur-sm">
          <div className="card-soft p-6 bg-white border-[#E8E0F2] max-w-md w-full shadow-xl">
            <div className="flex items-start justify-between pb-3 border-b border-[#E8E0F2]">
              <div className="flex items-center gap-3">
                <span className="text-3xl">{modal.event.emoji || '📚'}</span>
                <div>
                  <h2 className="text-base font-bold text-[#493A63]">{modal.event.title}</h2>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      CATEGORY_STYLES[modal.event.category] || CATEGORY_STYLES.other
                    }`}
                  >
                    {modal.event.category}
                  </span>
                </div>
              </div>
              <button onClick={() => setModal(null)} className="text-[#776B88] font-bold cursor-pointer">
                ✕
              </button>
            </div>

            <div className="py-4 space-y-2.5 text-xs">
              <p className="text-[#493A63] font-semibold">
                <span className="text-[#776B88] font-bold uppercase mr-1.5">When:</span>
                {modal.event.date}
                {modal.event.startTime ? ` · ${modal.event.startTime}` : ''}
                {modal.event.endTime ? `-${modal.event.endTime}` : ''}
              </p>
              {modal.event.description && (
                <p className="text-[#493A63] font-semibold leading-relaxed">
                  <span className="text-[#776B88] font-bold uppercase mr-1.5">Details:</span>
                  {modal.event.description}
                </p>
              )}
              {modal.event.reminderMinutes > 0 && (
                <p className="text-[#493A63] font-semibold">
                  <span className="text-[#776B88] font-bold uppercase mr-1.5">Reminder:</span>
                  {modal.event.reminderMinutes >= 1440
                    ? `${modal.event.reminderMinutes / 1440} day${modal.event.reminderMinutes === 1440 ? '' : 's'} before`
                    : `${modal.event.reminderMinutes} min before`}
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-[#E8E0F2] flex items-center justify-between">
              <button
                onClick={() => handleDelete(modal.event._id)}
                className="px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 text-xs font-bold cursor-pointer"
              >
                🗑️ Delete
              </button>
              <button
                onClick={() => openEdit(modal.event)}
                className="px-5 py-2 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs cursor-pointer"
              >
                ✏️ Edit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
