import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../../context/AppContext'
import getNotificationDestination from './notificationDestination'

const TYPE_STYLES = {
  mention: { icon: '💬', accent: '#9B7EDB' },
  upload: { icon: '📁', accent: '#6E9A7A' },
  task: { icon: '📝', accent: '#7398B8' },
  deadline: { icon: '⏰', accent: '#C08B4C' },
  note: { icon: '📓', accent: '#8C70B5' },
  comment: { icon: '📓', accent: '#8C70B5' },
  focus: { icon: '⏱️', accent: '#5D91A5' },
  join: { icon: '👥', accent: '#6E9A7A' },
}

function NotificationToast({ notification, onDismiss }) {
  const [paused, setPaused] = useState(false)
  const notificationId = String(notification._id)
  const title = notification.title || 'New StudySphere notification'
  const destination = getNotificationDestination(notification)
  const typeStyle = TYPE_STYLES[notification.type] || { icon: '🔔', accent: '#9B7EDB' }
  const senderName =
    typeof notification.sender === 'object'
      ? notification.sender?.name
      : null
  const createdAt = notification.createdAt
    ? new Date(notification.createdAt)
    : new Date()
  const timeLabel = Number.isNaN(createdAt.getTime())
    ? 'Just now'
    : createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  useEffect(() => {
    if (paused) return undefined
    const timeoutId = window.setTimeout(() => onDismiss(notificationId), 6500)
    return () => window.clearTimeout(timeoutId)
  }, [notificationId, onDismiss, paused])

  const content = (
    <>
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F8F5FF] text-lg">
        {typeStyle.icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-3">
          <span className="truncate text-sm font-bold text-[#493A63]">{title}</span>
          <span className="shrink-0 text-[10px] font-medium text-[#776B88]">{timeLabel}</span>
        </span>
        {senderName && <span className="mt-0.5 block text-[11px] font-semibold text-[#776B88]">From {senderName}</span>}
        <span className="mt-1 block break-words text-xs leading-relaxed text-[#5C4F70]">
          {notification.message}
        </span>
      </span>
    </>
  )

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false)
      }}
      className="relative motion-safe:animate-[notification-toast-in_180ms_ease-out] flex items-start gap-3 rounded-2xl border border-[#E8E0F2] border-l-4 bg-white p-3.5 pr-12 text-left shadow-[0_12px_30px_rgba(73,58,99,.18)]"
      style={{ borderLeftColor: typeStyle.accent }}
    >
      {destination ? (
        <Link
          to={destination}
          onClick={() => onDismiss(notificationId)}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A58C1]"
        >
          {content}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-start gap-3">{content}</div>
      )}
      <button
        type="button"
        aria-label={`Dismiss notification: ${title}`}
        onClick={() => onDismiss(notificationId)}
        className="absolute right-2 top-2 rounded-lg p-1.5 text-[#776B88] transition-colors hover:bg-[#F3ECFE] hover:text-[#493A63] focus-visible:outline-2 focus-visible:outline-[#7A58C1]"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  )
}

export default function NotificationToastStack() {
  const { notificationToasts, dismissNotificationToast } = useApp()
  if (!notificationToasts.length) return null

  return (
    <div
      aria-label="New notifications"
      className="fixed right-3 top-16 z-[70] flex max-h-[calc(100vh-5rem)] w-[calc(100vw-1.5rem)] max-w-sm flex-col gap-3 overflow-y-auto p-1 sm:right-5 sm:top-20"
    >
      {notificationToasts.map((notification) => (
        <NotificationToast
          key={notification._id}
          notification={notification}
          onDismiss={dismissNotificationToast}
        />
      ))}
    </div>
  )
}
