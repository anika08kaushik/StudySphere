import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react'
import { useAuth } from '../hooks/useAuth'
import notificationService from '../services/notificationService'
import { connectSocket, disconnectSocket, onNewNotification, offNewNotification } from '../services/socket'

const AppContext = createContext(null)

const DEFAULT_AVATAR = {
  preset: 'maya',
  name: '',
  hairStyle: 'long',
  hairColor: '#493A63', // dark plum
  skinTone: '#F3C5A5', // warm peach
  outfitStyle: 'hoodie',
  outfitColor: '#9B7EDB', // lavender primary
  accessory: 'headphones',
}

export function AppProvider({ children }) {
  const { user, token, isAuthenticated } = useAuth()
  const [currentGroup, setCurrentGroup] = useState(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [notificationToasts, setNotificationToasts] = useState([])
  const [avatarConfig, setAvatarConfig] = useState(DEFAULT_AVATAR)
  const [activeDeskId, setActiveDeskId] = useState(null)
  const [isStudying, setIsStudying] = useState(false)
  const seenNotificationIdsRef = useRef(new Set())

  const updateAvatar = (newConfig) => {
    setAvatarConfig((prev) => ({ ...prev, ...newConfig }))
  }

  useEffect(() => {
    if (isAuthenticated && token) {
      connectSocket(user, token)
    } else {
      disconnectSocket()
    }
  }, [isAuthenticated, token, user])

  useEffect(() => {
    if (!isAuthenticated || !token) {
      return undefined
    }

    let active = true
    notificationService.getNotifications()
      .then((response) => {
        const notifications = response.data?.data
        if (active && Array.isArray(notifications)) {
          setUnreadCount(notifications.filter((notification) => !notification.read).length)
        }
      })
      .catch((error) => {
        console.error('Unable to load the initial notification count:', error)
      })

    return () => {
      active = false
    }
  }, [isAuthenticated, token])

  useEffect(() => {
    const handleLiveNotif = (notif) => {
      const currentUserId = user?.id || user?._id
      const recipientId =
        typeof notif?.recipient === 'object'
          ? notif.recipient?._id || notif.recipient?.id
          : notif?.recipient
      const notificationId = notif?._id ? String(notif._id) : ''
      if (!currentUserId || !recipientId || !notificationId) return
      if (String(recipientId) !== String(currentUserId)) return

      const seenIds = seenNotificationIdsRef.current
      if (seenIds.has(notificationId)) return
      seenIds.add(notificationId)
      if (seenIds.size > 500) seenIds.delete(seenIds.values().next().value)

      if (!notif.read) setUnreadCount((count) => count + 1)
      setNotificationToasts((current) =>
        [notif, ...current.filter((toast) => String(toast._id) !== notificationId)].slice(0, 5),
      )
    }

    onNewNotification(handleLiveNotif)
    return () => {
      offNewNotification(handleLiveNotif)
    }
  }, [user])

  const dismissNotificationToast = useCallback((notificationId) => {
    setNotificationToasts((current) =>
      current.filter((toast) => String(toast._id) !== String(notificationId)),
    )
  }, [])

  return (
    <AppContext.Provider
      value={{
        currentGroup,
        setCurrentGroup,
        unreadCount,
        setUnreadCount,
        notificationToasts,
        dismissNotificationToast,
        avatarConfig,
        updateAvatar,
        activeDeskId,
        setActiveDeskId,
        isStudying,
        setIsStudying,
      }}
    >
      {children}
    </AppContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useApp = () => useContext(AppContext)

