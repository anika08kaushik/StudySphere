import { useState, useRef, useEffect, useMemo } from 'react'
import Avatar from '../../components/ui/Avatar'
import { useAuth } from '../../hooks/useAuth'
import api from '../../services/api'
import chatService from '../../services/chatService'
import socket, {
  connectSocket,
  joinGroup,
  leaveGroup,
  sendMessage,
  emitTyping,
  reactToMessage,
} from '../../services/socket'

const EMOJI_OPTIONS = ['👍', '❤️', '💡', '🔥', '👏', '🎉']
const MESSAGE_BUBBLE_COLORS = [
  { name: 'Lavender', value: '#EDE5FA' },
  { name: 'Mint', value: '#E5F2E8' },
  { name: 'Pastel blue', value: '#E5EFF9' },
  { name: 'Soft pink', value: '#F9E7EF' },
  { name: 'Warm cream', value: '#FBF0D9' },
]
const DEFAULT_MESSAGE_BUBBLE_COLOR = MESSAGE_BUBBLE_COLORS[0].value

const normalizeReactions = (reactions = []) => {
  const grouped = new Map()
  for (const reaction of reactions) {
    const current = grouped.get(reaction.emoji) || { emoji: reaction.emoji, count: 0, users: [] }
    current.count += 1
    if (reaction.userName && !current.users.includes(reaction.userName)) {
      current.users.push(reaction.userName)
    }
    grouped.set(reaction.emoji, current)
  }
  return [...grouped.values()]
}

export default function GroupChat({ groupId, members = [] }) {
  const { user, token, updateUser } = useAuth()
  const [loungeGroupId, setLoungeGroupId] = useState('')
  const activeGroupId = groupId || loungeGroupId
  const [msgList, setMsgList] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(true)
  const [messagesError, setMessagesError] = useState('')
  const [chatOperationError, setChatOperationError] = useState('')
  const [groupError, setGroupError] = useState('')
  const [loungeResolution, setLoungeResolution] = useState(0)
  const [input, setInput] = useState('')
  const [replyingTo, setReplyingTo] = useState(null)
  const [editingMessageId, setEditingMessageId] = useState(null)
  const [editInput, setEditInput] = useState('')
  const [typingUsers, setTypingUsers] = useState([])
  const [onlineMembers, setOnlineMembers] = useState([])
  const [roomMembers, setRoomMembers] = useState(members)
  const [searchQuery, setSearchQuery] = useState('')
  const [activeReactionPicker, setActiveReactionPicker] = useState(null)
  const [pinnedMessage, setPinnedMessage] = useState(null)
  const [messageBubbleColor, setMessageBubbleColor] = useState(
    user?.messageBubbleColor || DEFAULT_MESSAGE_BUBBLE_COLOR,
  )
  const [savingMessageColor, setSavingMessageColor] = useState(false)

  // Mentions State
  const [showMentionSuggestions, setShowMentionSuggestions] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [selectedMentions, setSelectedMentions] = useState([])

  // Attachments State
  const [attachments, setAttachments] = useState([])
  const fileInputRef = useRef(null)
  const bottomRef = useRef(null)
  const typingTimeoutRef = useRef(null)

  const currentUserId = user?.id || user?._id || ''
  const currentUserName = user?.name || 'Student'
  const currentUserProfilePhoto = user?.profilePhoto || null
  const isStudentLounge = !groupId

  const getMemberDisplayName = (member) => {
    if (member?.name && member.name !== 'Classmate' && member.name !== 'Student') {
      return member.name
    }
    const memberId = String(member?.id || member?._id || '')
    const matched = [...members, ...roomMembers].find((m) => String(m.id || m._id) === memberId)
    if (matched?.name) return matched.name
    if (memberId && memberId === String(currentUserId)) return currentUserName
    return member?.name || 'Student'
  }

  // Dynamic known members for mention autocompletion from presence, room members, and active chat participants
  const mentionCandidates = useMemo(() => {
    const candidateMap = new Map()

    // 1. Online room members from socket presence
    if (Array.isArray(onlineMembers)) {
      onlineMembers.forEach((m) => {
        const id = String(m?.id || m?._id || '')
        const name = m?.name
        if (id && name && name !== 'Classmate' && name !== 'Student') {
          candidateMap.set(id, {
            id,
            _id: id,
            name,
            profilePhoto: m.profilePhoto,
            isOnline: true,
          })
        }
      })
    }

    // 2. Members from props and API
    const allKnown = [...(members || []), ...(roomMembers || [])]
    allKnown.forEach((m) => {
      const id = String(m?.id || m?._id || '')
      const name = m?.name
      if (id && name && !candidateMap.has(id)) {
        candidateMap.set(id, {
          id,
          _id: id,
          name,
          profilePhoto: m.profilePhoto,
          isOnline: false,
        })
      }
    })

    // 3. Previous message senders in current lounge/channel
    if (Array.isArray(msgList)) {
      msgList.forEach((m) => {
        const s = m?.senderId
        const id = String(s?.id || s?._id || '')
        const name = s?.name
        if (id && name && name !== 'Classmate' && name !== 'Student' && !candidateMap.has(id)) {
          candidateMap.set(id, {
            id,
            _id: id,
            name,
            profilePhoto: s.profilePhoto,
            isOnline: false,
          })
        }
      })
    }

    // Exclude current user from mentioning themselves
    candidateMap.delete(String(currentUserId))

    return Array.from(candidateMap.values())
  }, [onlineMembers, members, roomMembers, msgList, currentUserId])

  // Helper to highlight @mentions smoothly in chat bubbles
  const renderMessageContent = (content) => {
    if (!content) return null
    const wordsAndMentions = content.split(/(@[\w-]+)/g)
    return wordsAndMentions.map((part, i) => {
      if (part.startsWith('@')) {
        return (
          <span
            key={i}
            className="inline-block rounded-md border border-[#C9B8E8] bg-white/80 px-1.5 py-0.5 text-[11px] font-extrabold text-[#6B46C1]"
          >
            {part}
          </span>
        )
      }

      return <span key={i}>{part}</span>
    })
  }

  const handleMessageColorChange = async (color) => {
    if (savingMessageColor || color === messageBubbleColor) return
    setSavingMessageColor(true)
    setChatOperationError('')
    try {
      const response = await api.put('/users/profile', { messageBubbleColor: color })
      const savedColor = response.data?.data?.messageBubbleColor
      if (!MESSAGE_BUBBLE_COLORS.some((option) => option.value === savedColor)) {
        throw new Error('The saved message color response was invalid.')
      }
      setMessageBubbleColor(savedColor)
      updateUser({ messageBubbleColor: savedColor })
    } catch (error) {
      setChatOperationError(error.response?.data?.message || error.message || 'Unable to save message color.')
    } finally {
      setSavingMessageColor(false)
    }
  }

  useEffect(() => {
    if (groupId) return

    let cancelled = false
    const resolveLounge = async () => {
      try {
        const res = await api.get('/groups/lounge')
        if (res.data?.data?._id) {
          if (!cancelled) {
            setLoungeGroupId(String(res.data.data._id))
            setGroupError('')
          }
        } else {
          throw new Error('The Student Lounge response did not include a group ID.')
        }
      } catch (err) {
        if (!cancelled) {
          setGroupError(err.response?.data?.message || err.message || 'Unable to load the Student Lounge.')
        }
      }
    }

    resolveLounge()
    return () => {
      cancelled = true
    }
  }, [groupId, loungeResolution])

  // Fetch real group/lounge members for dynamic mentions and profiles
  useEffect(() => {
    if (!activeGroupId) return
    const fetchRoomMembers = async () => {
      try {
        const res = await api.get(`/groups/${activeGroupId}/members`)
        if (res.data?.data && Array.isArray(res.data.data)) {
          setRoomMembers(res.data.data)
        }
      } catch (err) {
        console.warn('Unable to load group members:', err.message)
      }
    }
    fetchRoomMembers()
  }, [activeGroupId])

  useEffect(() => {
    if (!activeGroupId) return undefined

    let cancelled = false
    const loadMessages = async () => {
      setMessagesLoading(true)
      setMessagesError('')
      try {
        const response = await chatService.getMessages(activeGroupId)
        const data = response.data?.data
        if (!Array.isArray(data)) throw new Error('The chat response was invalid.')
        if (cancelled) return
        setMsgList(data.map((message) => ({
          ...message,
          reactions: normalizeReactions(message.reactions),
        })))
        const pinned = data.find((m) => m.pinned)
        setPinnedMessage(pinned?.content || null)
      } catch (loadError) {
        if (!cancelled) {
          setMsgList([])
          setPinnedMessage(null)
          setMessagesError(loadError.response?.data?.message || loadError.message || 'Unable to load messages.')
        }
      } finally {
        if (!cancelled) setMessagesLoading(false)
      }
    }

    // Socket Handlers
    const handleNewMessage = (newMsg) => {
      setMsgList((current) => {
        if (current.some((m) => m._id === newMsg._id)) return current

        const senderId = String(newMsg.senderId?._id || newMsg.senderId?.id || newMsg.senderId || '')
        const tempIdx = current.findIndex(
          (m) =>
            (newMsg.clientTempId && m._id === newMsg.clientTempId) ||
            (String(m._id).startsWith('temp-') &&
              String(m.senderId?._id || m.senderId?.id) === senderId &&
              (m.content === newMsg.content || (m.attachments?.length > 0 && newMsg.attachments?.length > 0)))
        )

        if (tempIdx !== -1) {
          const next = [...current]
          next[tempIdx] = newMsg
          return next
        }

        return [...current, newMsg]
      })
    }

    const handleMessageEdited = ({ messageId, content, isEdited, editedAt }) => {
      setMsgList((current) =>
        current.map((m) => (m._id === messageId ? { ...m, content, isEdited, editedAt } : m))
      )
    }

    const handleMessageDeleted = ({ messageId }) => {
      setMsgList((current) => {
        const deletedMessage = current.find((message) => message._id === messageId)
        if (deletedMessage?.pinned) setPinnedMessage(null)
        return current.filter((message) => message._id !== messageId)
      })
    }

    const handleMessagePinned = ({ messageId, pinned }) => {
      setMsgList((current) =>
        current.map((m) => {
          if (m._id === messageId) {
            if (pinned) setPinnedMessage(m.content)
            else setPinnedMessage(null)
            return { ...m, pinned }
          }
          return m
        })
      )
    }

    const handleTypingUpdate = (data) => {
      if (String(data.groupId) !== String(activeGroupId)) return
      if (data.userId === currentUserId) return

      setTypingUsers((prev) => {
        if (data.isTyping) {
          if (!prev.includes(data.userName)) return [...prev, data.userName]
          return prev
        }
        return prev.filter((name) => name !== data.userName)
      })
    }

    const handleReactionUpdate = ({ messageId, emoji, userName, added }) => {
      setMsgList((current) =>
        current.map((msg) => {
          if (msg._id !== messageId) return msg
          const reactions = [...(msg.reactions || [])]
          const index = reactions.findIndex((reaction) => reaction.emoji === emoji)
          if (added && index !== -1) {
            const existing = reactions[index]
            reactions[index] = {
              ...existing,
              count: existing.count + 1,
              users: existing.users.includes(userName)
                ? existing.users
                : [...existing.users, userName],
            }
          } else if (added) {
            reactions.push({ emoji, count: 1, users: [userName] })
          } else if (index !== -1) {
            const existing = reactions[index]
            const users = existing.users.filter((name) => name !== userName)
            const count = Math.max(0, existing.count - 1)
            if (count === 0) reactions.splice(index, 1)
            else reactions[index] = { ...existing, count, users }
          }
          return { ...msg, reactions }
        })
      )
    }

    const handlePresenceUpdate = (data) => {
      if (data.members && Array.isArray(data.members)) {
        setOnlineMembers(data.members)
      }
    }

    const handleChatError = (err) => {
      setChatOperationError(err.message || 'A chat operation failed.')
    }

    loadMessages()
    connectSocket(
      { id: currentUserId, name: currentUserName, profilePhoto: currentUserProfilePhoto },
      token,
    )
    joinGroup(activeGroupId)

    socket.on('message:new', handleNewMessage)
    socket.on('message:edited', handleMessageEdited)
    socket.on('message:deleted', handleMessageDeleted)
    socket.on('message:pinned', handleMessagePinned)
    socket.on('typing:update', handleTypingUpdate)
    socket.on('message:reaction_update', handleReactionUpdate)
    socket.on('presence:update', handlePresenceUpdate)
    socket.on('chat:error', handleChatError)

    return () => {
      socket.off('message:new', handleNewMessage)
      socket.off('message:edited', handleMessageEdited)
      socket.off('message:deleted', handleMessageDeleted)
      socket.off('message:pinned', handleMessagePinned)
      socket.off('typing:update', handleTypingUpdate)
      socket.off('message:reaction_update', handleReactionUpdate)
      socket.off('presence:update', handlePresenceUpdate)
      socket.off('chat:error', handleChatError)
      leaveGroup(activeGroupId)
      cancelled = true
    }
  }, [activeGroupId, currentUserId, currentUserName, currentUserProfilePhoto, token])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [msgList, typingUsers])

  const handleInputChange = (e) => {
    const val = e.target.value
    setInput(val)

    // Check for @ mention trigger
    const lastWord = val.split(' ').pop()
    if (lastWord.startsWith('@')) {
      setShowMentionSuggestions(true)
      setMentionQuery(lastWord.slice(1).toLowerCase())
    } else {
      setShowMentionSuggestions(false)
    }

    if (!typingTimeoutRef.current) {
      emitTyping(activeGroupId, true)
    } else {
      clearTimeout(typingTimeoutRef.current)
    }

    typingTimeoutRef.current = setTimeout(() => {
      emitTyping(activeGroupId, false)
      typingTimeoutRef.current = null
    }, 1500)
  }

  const handleSelectMention = (member) => {
    const words = input.split(' ')
    words.pop()
    words.push(`@${member.name} `)
    setInput(words.join(' '))
    setSelectedMentions((prev) => [...prev, member.id || member._id])
    setShowMentionSuggestions(false)
  }

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const newAttachment = {
        name: file.name,
        url: reader.result,
        fileType: file.type.includes('pdf') ? 'pdf' : file.type.includes('image') ? 'image' : 'file',
        size: Math.round(file.size / 1024),
      }
      setAttachments((prev) => [...prev, newAttachment])
    }
    reader.readAsDataURL(file)
  }

  const handleSend = (e) => {
    e.preventDefault()
    if (!input.trim() && attachments.length === 0) return

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
      typingTimeoutRef.current = null
      emitTyping(activeGroupId, false)
    }

    const payloadReply = replyingTo
      ? {
          messageId: replyingTo._id,
          senderName: replyingTo.senderName,
          content: replyingTo.content.slice(0, 80),
        }
      : null

    // Extract inline @mentions if typed directly
    const candidateMembers = mentionCandidates
    const mentionsFromText = []
    const words = input.split(/\s+/)
    words.forEach((w) => {
      if (w.startsWith('@')) {
        const queryName = w.slice(1).toLowerCase().replace(/[^a-zA-Z0-9_-]/g, '')
        if (queryName) {
          const matched = candidateMembers.find((m) => {
            const dName = getMemberDisplayName(m).toLowerCase()
            return dName === queryName || dName.startsWith(queryName) || m.name?.toLowerCase().startsWith(queryName)
          })
          if (matched) {
            const mid = String(matched.id || matched._id)
            if (!selectedMentions.includes(mid)) {
              mentionsFromText.push(mid)
            }
          }
        }
      }
    })
    const finalMentions = Array.from(new Set([...selectedMentions, ...mentionsFromText]))

    const clientTempId = `temp-${Date.now()}`
    const targetGroupId = activeGroupId
    if (!targetGroupId) return

    sendMessage(targetGroupId, input.trim(), payloadReply, finalMentions, attachments, clientTempId)

    const optimisticMsg = {
      _id: clientTempId,
      groupId: targetGroupId,
      senderId: {
        _id: currentUserId,
        id: currentUserId,
        name: currentUserName,
        profilePhoto: currentUserProfilePhoto,
        messageBubbleColor,
      },
      content: input.trim(),
      replyTo: payloadReply,
      attachments: [...attachments],
      reactions: [],
      pinned: false,
      isEdited: false,
      createdAt: new Date().toISOString(),
    }

    setMsgList((prev) => [...prev, optimisticMsg])
    setInput('')
    setReplyingTo(null)
    setSelectedMentions([])
    setAttachments([])
  }

  const handleReactionClick = (messageId, emoji) => {
    reactToMessage(activeGroupId, messageId, emoji)
    setActiveReactionPicker(null)
  }

  const handleSaveEdit = (messageId) => {
    if (!editInput.trim()) return
    socket.emit('message:edit', { groupId: activeGroupId, messageId, content: editInput.trim() })
    setEditingMessageId(null)
    setEditInput('')
  }

  const handleDeleteMessage = (messageId) => {
    socket.emit('message:delete', { groupId: activeGroupId, messageId })
  }

  const handleTogglePin = (message) => {
    const nextPinState = !message.pinned
    socket.emit('message:pin', { groupId: activeGroupId, messageId: message._id, pinned: nextPinState })
  }

  // Filter messages by search
  const filteredMessages = msgList.filter((m) => {
    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase()
    const contentMatch = m.content?.toLowerCase().includes(q)
    const authorMatch = m.senderId?.name?.toLowerCase().includes(q)
    const attachmentMatch = m.attachments?.some((a) => a.name.toLowerCase().includes(q))
    return contentMatch || authorMatch || attachmentMatch
  })

  if (!activeGroupId) {
    return (
      <div role={groupError ? 'alert' : undefined} className="card-soft p-8 bg-white border-[#E8E0F2] text-center">
        <p className="text-sm font-bold text-[#493A63]">
          {groupError || 'Loading the Student Lounge…'}
        </p>
        {groupError && (
          <button
            type="button"
            onClick={() => setLoungeResolution((attempt) => attempt + 1)}
            className="mt-3 text-xs font-bold text-[#7A58C1] hover:underline"
          >
            Try again
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {chatOperationError && (
        <p role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700">
          {chatOperationError}
        </p>
      )}
      {/* Top Header Card */}
      <div className="card-soft p-5 bg-white border-[#E8E0F2] flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">💬</span>
            <h1 className="text-xl font-bold text-[#493A63]">Study Collaboration Hub</h1>
            <span className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-[#E9DFFF] text-[#493A63] border border-[#C9B8E8]">
              Group Chat
            </span>
          </div>
          <p className="text-xs text-[#776B88] mt-1">
            Real-time chat, file sharing, mentions, reactions & active peer presence
          </p>
        </div>

        <div className="flex items-center gap-4">
          {/* Quick Search */}
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chat or files..."
              className="pl-8 pr-3 py-1.5 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-xs font-medium text-[#493A63] focus:outline-none focus:border-[#9B7EDB] w-40 sm:w-52 transition-all"
            />
            <span className="absolute left-2.5 top-2 text-xs text-[#776B88]">🔍</span>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1.5 text-xs text-[#776B88] hover:text-[#493A63]"
              >
                ✕
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 bg-[#F8F5FF] px-3.5 py-1.5 rounded-xl border border-[#E8E0F2]">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold text-[#493A63]">
              {onlineMembers.length} Online
            </span>
          </div>

          {isStudentLounge && (
            <div className="flex items-center gap-2 rounded-xl border border-[#E8E0F2] bg-white px-3 py-2">
              <span className="text-[10px] font-bold text-[#776B88]">Bubble colour</span>
              <div role="group" aria-label="Choose your Student Lounge message colour" className="flex items-center gap-1">
                {MESSAGE_BUBBLE_COLORS.map((color) => (
                  <button
                    key={color.value}
                    type="button"
                    aria-label={`${color.name} message colour`}
                    aria-pressed={messageBubbleColor === color.value}
                    title={color.name}
                    disabled={savingMessageColor}
                    onClick={() => handleMessageColorChange(color.value)}
                    className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 disabled:opacity-60 ${
                      messageBubbleColor === color.value
                        ? 'border-[#493A63] ring-2 ring-[#9B7EDB]/40 ring-offset-1'
                        : 'border-[#493A63]/20'
                    }`}
                    style={{ backgroundColor: color.value }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Chat Layout */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-5 h-[640px]">
        {/* Left Sidebar: Live Group Presence */}
        <div className="card-soft p-4 bg-white border-[#E8E0F2] flex flex-col justify-between hidden md:flex">
          <div className="pt-2">
            <div className="flex items-center justify-between mb-2 px-1">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#776B88]">
                ONLINE MEMBERS
              </p>
              <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100">
                Live
              </span>
            </div>
            <div className="space-y-2 max-h-40 overflow-y-auto">
              {onlineMembers.length === 0 ? (
                <p className="px-2 py-3 text-[11px] text-[#776B88]">No members are currently online.</p>
              ) : onlineMembers.map((member, idx) => {
                const isCurrent = String(member.id || member._id) === String(currentUserId)
                const rawName = getMemberDisplayName(member)
                const displayName = isCurrent ? `${rawName} (You)` : rawName
                return (
                  <div
                    key={member.id || member._id || idx}
                    className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-[#F8F5FF] transition-colors"
                  >
                    <Avatar name={rawName} size="sm" status="online" src={member.profilePhoto} />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-[#493A63] truncate">{displayName}</p>
                      <p className="text-[10px] text-emerald-600 font-medium">Online</p>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right Area: Messages Stream & Input Box */}
        <div className="md:col-span-3 card-soft bg-white border-[#E8E0F2] flex flex-col h-full overflow-hidden">
          {/* Group Header & Pinned Notice */}
          <div className="p-3.5 border-b border-[#E8E0F2] bg-[#F8F5FF] flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-[#493A63]">Group messages</h3>
              <p className="text-[10px] text-[#776B88]">Messages shared with this group</p>
            </div>
            {pinnedMessage && (
              <div className="flex items-center gap-2 px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 animate-fadeIn">
                <span>📌</span>
                <span className="font-semibold truncate max-w-xs">{pinnedMessage}</span>
                <button onClick={() => setPinnedMessage(null)} className="text-amber-600 hover:text-amber-900 ml-1">✕</button>
              </div>
            )}
          </div>

          {/* Messages Stream */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4 bg-[#F8F5FF]/30">
            {messagesLoading ? (
              <div className="p-8 text-center text-xs font-semibold text-[#776B88]">Loading messages…</div>
            ) : messagesError ? (
              <div role="alert" className="p-8 text-center text-xs font-semibold text-rose-700">
                {messagesError}
              </div>
            ) : filteredMessages.length === 0 && (
              <div className="p-8 text-center">
                <span className="text-3xl">💬</span>
                <p className="text-xs font-bold text-[#493A63] mt-2">
                  {searchQuery ? 'No matching messages found' : 'No messages in this group yet'}
                </p>
                <p className="text-[11px] text-[#776B88] mt-1">Start collaborating with your study group!</p>
              </div>
            )}

            {filteredMessages.map((message) => {
              const senderId = message.senderId?.id || message.senderId?._id || message.senderId
              const isMe = String(senderId) === String(currentUserId)
              const senderName = message.senderId?.name || (isMe ? currentUserName : 'Student')
              const isPickerOpen = activeReactionPicker === message._id
              const isEditing = editingMessageId === message._id

              return (
                <div
                  key={message._id}
                  className={`group relative flex items-start gap-3 ${isMe ? 'flex-row-reverse' : ''}`}
                >
                  <Avatar name={senderName} size="sm" src={message.senderId?.profilePhoto} />

                  <div className={`max-w-xs sm:max-w-md ${isMe ? 'text-right' : ''}`}>
                    {/* Author & Timestamp */}
                    <div className="flex items-center gap-2 px-1 mb-1">
                      <span className="text-[11px] font-bold text-[#493A63]">{senderName}</span>
                      <span className="text-[9px] text-[#776B88]">
                        {message.createdAt
                          ? new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : 'Just now'}
                      </span>
                      {message.isEdited && (
                        <span className="text-[9px] text-[#776B88] italic">(edited)</span>
                      )}
                      {message.pinned && <span className="text-[10px]">📌</span>}
                    </div>

                    {/* Replied Context Bubble */}
                    {message.replyTo && (
                      <div
                        className={`text-[10px] p-2 rounded-xl mb-1 border italic text-[#776B88] ${
                          isMe ? 'bg-white/75 border-[#493A63]/10 text-left' : 'bg-white border-[#E8E0F2]'
                        }`}
                      >
                        <span className="font-bold text-[#493A63]">Replying to {message.replyTo.senderName}:</span>{' '}
                        <span>"{message.replyTo.content}"</span>
                      </div>
                    )}

                    {/* Message Bubble or Edit Input */}
                    {isEditing ? (
                      <div className="space-y-2 bg-white p-2.5 rounded-2xl border border-[#9B7EDB]">
                        <input
                          type="text"
                          value={editInput}
                          onChange={(e) => setEditInput(e.target.value)}
                          className="w-full text-xs text-[#493A63] p-1.5 rounded-lg border border-[#E8E0F2] focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2 text-[10px]">
                          <button
                            onClick={() => setEditingMessageId(null)}
                            className="px-2 py-1 text-[#776B88] hover:text-[#493A63]"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => handleSaveEdit(message._id)}
                            className="px-3 py-1 bg-[#9B7EDB] text-white rounded-lg font-bold"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className={`relative rounded-2xl border border-[#493A63]/10 px-4 py-2.5 text-xs font-medium leading-relaxed text-[#493A63] shadow-xs ${
                          isMe ? 'rounded-tr-none' : 'rounded-tl-none'
                        }`}
                        style={{
                          backgroundColor: isMe
                            ? messageBubbleColor
                            : MESSAGE_BUBBLE_COLORS.some((color) => color.value === message.senderId?.messageBubbleColor)
                              ? message.senderId.messageBubbleColor
                              : DEFAULT_MESSAGE_BUBBLE_COLOR,
                        }}
                      >
                        {/* Highlights @mentions */}
                        {renderMessageContent(message.content)}

                        {/* File Attachments */}
                        {message.attachments && message.attachments.length > 0 && (
                          <div className={`space-y-1.5 ${message.content ? 'mt-2 border-t border-[#493A63]/15 pt-2' : ''}`}>
                            {message.attachments.map((att, i) => (
                              <div
                                key={i}
                                className="flex items-center gap-2 rounded-xl bg-white/75 p-2 text-xs text-[#493A63]"
                              >
                                <span>{att.fileType === 'pdf' ? '📄' : att.fileType === 'image' ? '🖼️' : '📎'}</span>
                                {att.url ? (
                                  <a
                                    href={att.url}
                                    download={att.name}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-bold truncate flex-1 hover:underline cursor-pointer"
                                    title={`Download ${att.name}`}
                                  >
                                    {att.name} ⬇️
                                  </a>
                                ) : (
                                  <span className="font-bold truncate flex-1">{att.name}</span>
                                )}
                                <span className="text-[10px] opacity-75">{att.size}KB</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Reactions Display */}
                    {message.reactions && message.reactions.length > 0 && (
                      <div className={`flex flex-wrap gap-1 mt-1.5 ${isMe ? 'justify-end' : ''}`}>
                        {message.reactions.map((r, i) => (
                          <button
                            key={i}
                            onClick={() => handleReactionClick(message._id, r.emoji)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-[#E8E0F2] text-[#493A63] shadow-xs hover:border-[#9B7EDB] transition-all"
                            title={r.users?.join(', ')}
                          >
                            <span>{r.emoji}</span>
                            <span>{r.count || 1}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Action Bar (Reply, React, Edit, Delete, Pin on Hover) */}
                    <div
                      className={`opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1.5 mt-1 text-[11px] ${
                        isMe ? 'justify-end' : ''
                      }`}
                    >
                      <button
                        onClick={() =>
                          setReplyingTo({
                            _id: message._id,
                            senderName,
                            content: message.content,
                          })
                        }
                        className="text-[#776B88] hover:text-[#9B7EDB] font-bold px-1"
                      >
                        ↩ Reply
                      </button>

                      <button
                        onClick={() => setActiveReactionPicker(isPickerOpen ? null : message._id)}
                        className="text-[#776B88] hover:text-[#9B7EDB] font-bold px-1"
                      >
                        😊 React
                      </button>

                      <button
                        onClick={() => handleTogglePin(message)}
                        className={`font-bold px-1 ${
                          message.pinned ? 'text-amber-600' : 'text-[#776B88] hover:text-amber-600'
                        }`}
                      >
                        {message.pinned ? 'Unpin' : '📌 Pin'}
                      </button>

                      {isMe && (
                        <>
                          <button
                            onClick={() => {
                              setEditingMessageId(message._id)
                              setEditInput(message.content)
                            }}
                            className="text-[#776B88] hover:text-[#9B7EDB] font-bold px-1"
                          >
                            ✏ Edit
                          </button>
                          <button
                            onClick={() => handleDeleteMessage(message._id)}
                            className="text-red-400 hover:text-red-600 font-bold px-1"
                          >
                            🗑
                          </button>
                        </>
                      )}
                    </div>

                    {/* Emoji Picker Dropdown */}
                    {isPickerOpen && (
                      <div className="absolute z-10 mt-1 p-1.5 bg-white border border-[#E8E0F2] rounded-2xl shadow-lg flex items-center gap-1.5 animate-fadeIn">
                        {EMOJI_OPTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            onClick={() => handleReactionClick(message._id, emoji)}
                            className="w-7 h-7 flex items-center justify-center rounded-xl hover:bg-[#F8F5FF] text-sm hover:scale-125 transition-transform"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {/* Live Typing Indicator */}
            {typingUsers.length > 0 && (
              <div className="flex items-center gap-2 text-xs font-semibold text-[#9B7EDB] italic py-1">
                <span className="w-2 h-2 rounded-full bg-[#9B7EDB] animate-bounce" />
                <span>
                  {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
                </span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {/* Mention Autocomplete Suggestions Box */}
          {showMentionSuggestions && (
            <div className="p-2 bg-white border-t border-[#E8E0F2] flex items-center gap-2 overflow-x-auto text-xs animate-fadeIn">
              <span className="text-[10px] font-bold text-[#776B88] px-2 whitespace-nowrap">Mention member:</span>
              {mentionCandidates
                .filter((m) => m.name.toLowerCase().includes(mentionQuery))
                .slice(0, 5)
                .map((m) => (
                  <button
                    key={m.id || m._id}
                    type="button"
                    onClick={() => handleSelectMention(m)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#F8F5FF] hover:bg-[#E9DFFF] text-[#493A63] font-bold transition-all shadow-2xs hover:scale-105"
                  >
                    <Avatar name={m.name} size="xs" src={m.profilePhoto} />
                    <span>@{m.name}</span>
                    {m.isOnline && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Online now" />}
                  </button>
                ))}
              {mentionCandidates.filter((m) => m.name.toLowerCase().includes(mentionQuery)).length === 0 && (
                <span className="text-[11px] text-[#776B88] italic px-2">No matching students found</span>
              )}
            </div>
          )}

          {/* Attachment Preview Drawer */}
          {attachments.length > 0 && (
            <div className="p-2 bg-[#F8F5FF] border-t border-[#E8E0F2] flex items-center gap-2 overflow-x-auto">
              {attachments.map((att, i) => (
                <div
                  key={i}
                  className="flex items-center gap-2 px-3 py-1 rounded-xl bg-white border border-[#E8E0F2] text-xs font-medium text-[#493A63]"
                >
                  <span>📎 {att.name}</span>
                  <button
                    onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                    className="text-red-500 font-bold ml-1"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Reply Context Banner */}
          {replyingTo && (
            <div className="px-4 py-2 bg-[#F3ECFE] border-t border-[#C9B8E8] flex items-center justify-between text-xs text-[#493A63]">
              <div className="truncate">
                <span className="font-bold">Replying to {replyingTo.senderName}:</span>{' '}
                <span className="text-[#776B88] italic">"{replyingTo.content}"</span>
              </div>
              <button
                onClick={() => setReplyingTo(null)}
                className="font-bold text-[#776B88] hover:text-[#493A63] ml-3"
              >
                ✕ Cancel
              </button>
            </div>
          )}

          {/* Message Input Form */}
          <form onSubmit={handleSend} className="p-3 bg-white border-t border-[#E8E0F2] flex items-center gap-2">
            {/* File Attachment Hidden Input */}
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach File / Document"
              className="p-2.5 rounded-xl border border-[#E8E0F2] hover:bg-[#F8F5FF] text-[#776B88] hover:text-[#493A63] transition-colors"
            >
              📎
            </button>

            <input
              type="text"
              value={input}
              onChange={handleInputChange}
              placeholder={
                replyingTo
                  ? `Replying to ${replyingTo.senderName}...`
                  : 'Write a message… (Use @ to mention)'
              }
              className="flex-1 px-4 py-2.5 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB] transition-all"
            />

            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs transition-all flex items-center gap-1.5"
            >
              <span>Send</span>
              <span>✈</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
