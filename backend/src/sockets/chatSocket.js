import mongoose from 'mongoose'
import Message from '../models/Message.js'
import Membership from '../models/Membership.js'
import StudyGroup from '../models/StudyGroup.js'
import { createNotification } from '../services/notificationService.js'

// In-memory room presence tracker for active students
const groupPresence = new Map()

const registerChatSocket = (io, socket) => {
  const getSenderInfo = () => ({
    _id: socket.user.userId,
    id: socket.user.userId,
    name: socket.user.name || 'Student',
    profilePhoto: socket.user?.profilePhoto || null,
  })

  const requireJoinedGroup = (groupId) => {
    const stringGroupId = String(groupId || '')
    if (!mongoose.isValidObjectId(stringGroupId) || !socket.rooms.has(stringGroupId)) {
      socket.emit('chat:error', { message: 'Join an active study group before using its chat' })
      return null
    }
    return stringGroupId
  }

  const getAuthorizedMessage = async (groupId, messageId) => {
    const stringGroupId = requireJoinedGroup(groupId)
    if (!stringGroupId) return null
    if (!mongoose.isValidObjectId(messageId)) {
      socket.emit('chat:error', { message: 'Invalid message ID' })
      return null
    }
    if (mongoose.connection.readyState !== 1) {
      socket.emit('chat:error', { message: 'Chat data is temporarily unavailable' })
      return null
    }

    const group = await StudyGroup.findById(stringGroupId).select('name').lean()
    if (!group) {
      socket.emit('chat:error', { message: 'Study group not found' })
      return null
    }
    if (group.name !== 'Student Lounge') {
      const membership = await Membership.findOne({
        userId: socket.user.userId,
        groupId: stringGroupId,
        status: 'active',
      }).select('_id').lean()
      if (!membership) {
        socket.emit('chat:error', { message: 'You are not an active member of this study group' })
        return null
      }
    }

    const message = await Message.findOne({ _id: messageId, groupId: stringGroupId })
      .select('senderId')
      .lean()
    if (!message) {
      socket.emit('chat:error', { message: 'Message not found in this study group' })
      return null
    }

    return { groupId: stringGroupId, message }
  }

  const getActiveMembers = (roomUsers) => {
    if (!roomUsers) return []
    const map = new Map()
    for (const info of roomUsers.values()) {
      const key = String(info.id || info._id)
      if (!map.has(key)) {
        map.set(key, info)
      }
    }
    return Array.from(map.values())
  }

  // 1. Group Room Join & Presence
  socket.on('group:join', async (groupId) => {
    try {
      const stringGroupId = String(groupId || '')
      const userId = socket.user.userId
      if (!mongoose.isValidObjectId(stringGroupId)) {
        socket.emit('chat:error', { message: 'Invalid study group ID' })
        return
      }
      if (mongoose.connection.readyState !== 1) {
        socket.emit('chat:error', { message: 'Chat data is temporarily unavailable' })
        return
      }

      const groupDoc = await StudyGroup.findById(stringGroupId).select('name').lean()
      if (!groupDoc) {
        socket.emit('chat:error', { message: 'Study group not found' })
        return
      }
      if (groupDoc.name !== 'Student Lounge') {
        const membership = await Membership.findOne({
          userId,
          groupId: stringGroupId,
          status: 'active',
        })
        if (!membership) {
          socket.emit('chat:error', { message: 'You are not an active member of this study group' })
          return
        }
      }

      socket.join(stringGroupId)

      // Track presence
      if (!groupPresence.has(stringGroupId)) {
        groupPresence.set(stringGroupId, new Map())
      }
      const roomUsers = groupPresence.get(stringGroupId)
      roomUsers.set(socket.id, getSenderInfo())

      socket.emit('group:joined', {
        groupId: stringGroupId,
      })

      // Broadcast updated online presence to room
      const activeMembers = getActiveMembers(roomUsers)
      io.to(stringGroupId).emit('presence:update', {
        groupId: stringGroupId,
        onlineCount: activeMembers.length,
        members: activeMembers,
      })
      // Direct emit to joining socket for instant local render
      socket.emit('presence:update', {
        groupId: stringGroupId,
        onlineCount: activeMembers.length,
        members: activeMembers,
      })
    } catch (error) {
      console.error('Group join error:', error)
      socket.emit('chat:error', {
        message: 'Unable to join study group',
      })
    }
  })

  // 2. Group Room Leave
  socket.on('group:leave', (groupId) => {
    const stringGroupId = String(groupId || '')
    if (!mongoose.isValidObjectId(stringGroupId) || !socket.rooms.has(stringGroupId)) return
    socket.leave(stringGroupId)

    if (groupPresence.has(stringGroupId)) {
      const roomUsers = groupPresence.get(stringGroupId)
      roomUsers.delete(socket.id)
      const activeMembers = getActiveMembers(roomUsers)
      io.to(stringGroupId).emit('presence:update', {
        groupId: stringGroupId,
        onlineCount: activeMembers.length,
        members: activeMembers,
      })
    }
  })

  // 3. Send Message (with Reply, Mentions, and Attachments)
  socket.on('message:send', async ({ groupId, content, replyTo, mentions = [], attachments = [], clientTempId }) => {
    try {
      const stringGroupId = String(groupId || '')
      const userId = socket.user.userId
      const sender = getSenderInfo()
      const trimmedContent = (content || '').trim()

      if (!trimmedContent && (!attachments || attachments.length === 0)) {
        socket.emit('chat:error', {
          message: 'Message content or attachment is required',
        })
        return
      }

      if (!mongoose.isValidObjectId(stringGroupId)) {
        socket.emit('chat:error', { message: 'Invalid study group ID' })
        return
      }
      if (mongoose.connection.readyState !== 1) {
        socket.emit('chat:error', { message: 'Chat data is temporarily unavailable' })
        return
      }

      const groupDoc = await StudyGroup.findById(stringGroupId).select('name').lean()
      if (!groupDoc) {
        socket.emit('chat:error', { message: 'Study group not found' })
        return
      }
      if (groupDoc.name !== 'Student Lounge') {
        const membership = await Membership.findOne({
          userId,
          groupId: stringGroupId,
          status: 'active',
        })
        if (!membership) {
          socket.emit('chat:error', { message: 'You are not an active member of this study group' })
          return
        }
      }

      // Mention notifications
      if (Array.isArray(mentions) && trimmedContent) {
        for (const mentionId of mentions) {
          createNotification({
            recipient: mentionId,
            sender: userId,
            groupId: stringGroupId,
            type: 'mention',
            title: 'New Chat Mention',
            message: `${sender.name} mentioned you in chat: "${trimmedContent.slice(0, 50)}..."`,
            io,
          })
        }
      }

      const message = await Message.create({
        groupId: stringGroupId,
        senderId: userId,
        content: trimmedContent,
        replyTo: replyTo || null,
        mentions,
        attachments,
      })

      const populatedMessage = await message.populate('senderId', 'name profilePhoto messageBubbleColor')
      const messageObj = populatedMessage.toObject ? populatedMessage.toObject() : populatedMessage
      io.to(stringGroupId).emit('message:new', { ...messageObj, clientTempId })
    } catch (error) {
      console.error('Send message error:', error)
      socket.emit('chat:error', {
        message: 'Failed to send message',
      })
    }
  })

  // 4. Typing Indicator
  socket.on('typing:start', ({ groupId }) => {
    const stringGroupId = requireJoinedGroup(groupId)
    if (!stringGroupId) return
    socket.to(stringGroupId).emit('typing:update', {
      groupId: stringGroupId,
      userId: socket.user.userId,
      userName: socket.user.name || 'Student',
      isTyping: true,
    })
  })

  socket.on('typing:stop', ({ groupId }) => {
    const stringGroupId = requireJoinedGroup(groupId)
    if (!stringGroupId) return
    socket.to(stringGroupId).emit('typing:update', {
      groupId: stringGroupId,
      userId: socket.user.userId,
      userName: socket.user.name || 'Student',
      isTyping: false,
    })
  })

  // 5. Message Reactions
  socket.on('message:react', async ({ groupId, messageId, emoji } = {}) => {
    try {
      const authorized = await getAuthorizedMessage(groupId, messageId)
      if (!authorized) return
      if (typeof emoji !== 'string' || !emoji.trim()) {
        socket.emit('chat:error', { message: 'Emoji is required' })
        return
      }
      const userId = socket.user.userId
      const existingReaction = await Message.exists({
        _id: messageId,
        groupId: authorized.groupId,
        reactions: { $elemMatch: { emoji: emoji.trim(), userId } },
      })
      if (existingReaction) {
        await Message.updateOne(
          { _id: messageId, groupId: authorized.groupId },
          { $pull: { reactions: { emoji: emoji.trim(), userId } } },
        )
      } else {
        await Message.updateOne(
          { _id: messageId, groupId: authorized.groupId },
          {
            $push: {
              reactions: {
                emoji: emoji.trim(),
                userId,
                userName: socket.user.name || 'Student',
              },
            },
          },
        )
      }
      io.to(authorized.groupId).emit('message:reaction_update', {
        groupId: authorized.groupId,
        messageId,
        emoji: emoji.trim(),
        userId,
        userName: socket.user.name || 'Student',
        added: !existingReaction,
      })
    } catch (error) {
      console.error('Chat reaction socket error:', error)
      socket.emit('chat:error', { message: 'Unable to update message reaction' })
    }
  })

  // 6. Live Message Edit
  socket.on('message:edit', async ({ groupId, messageId, content } = {}) => {
    try {
      const authorized = await getAuthorizedMessage(groupId, messageId)
      if (!authorized) return
      if (String(authorized.message.senderId) !== String(socket.user.userId)) {
        socket.emit('chat:error', { message: 'You can only edit your own messages' })
        return
      }
      if (typeof content !== 'string' || !content.trim()) {
        socket.emit('chat:error', { message: 'Updated content is required' })
        return
      }
      const editedAt = new Date()
      await Message.updateOne(
        { _id: messageId, groupId: authorized.groupId },
        { $set: { content: content.trim(), isEdited: true, editedAt } },
      )
      io.to(authorized.groupId).emit('message:edited', {
        groupId: authorized.groupId,
        messageId,
        content: content.trim(),
        isEdited: true,
        editedAt: editedAt.toISOString(),
      })
    } catch (error) {
      console.error('Chat edit socket error:', error)
      socket.emit('chat:error', { message: 'Unable to edit message' })
    }
  })

  // 7. Live Message Delete
  socket.on('message:delete', async ({ groupId, messageId } = {}) => {
    try {
      const authorized = await getAuthorizedMessage(groupId, messageId)
      if (!authorized) return
      if (String(authorized.message.senderId) !== String(socket.user.userId)) {
        const membership = await Membership.findOne({
          userId: socket.user.userId,
          groupId: authorized.groupId,
          role: { $in: ['leader', 'admin'] },
          status: 'active',
        }).select('_id').lean()
        if (!membership) {
          socket.emit('chat:error', { message: 'You do not have permission to delete this message' })
          return
        }
      }
      const deletion = await Message.deleteOne({
        _id: messageId,
        groupId: authorized.groupId,
      })
      if (!deletion.deletedCount) {
        socket.emit('chat:error', { message: 'Message not found in this study group' })
        return
      }
      io.to(authorized.groupId).emit('message:deleted', {
        groupId: authorized.groupId,
        messageId,
      })
    } catch (error) {
      console.error('Chat delete socket error:', error)
      socket.emit('chat:error', { message: 'Unable to delete message' })
    }
  })

  // 8. Live Pin/Unpin
  socket.on('message:pin', async ({ groupId, messageId, pinned } = {}) => {
    try {
      const authorized = await getAuthorizedMessage(groupId, messageId)
      if (!authorized) return
      if (typeof pinned !== 'boolean') {
        socket.emit('chat:error', { message: 'Pinned state must be a boolean' })
        return
      }
      await Message.updateOne(
        { _id: messageId, groupId: authorized.groupId },
        { $set: { pinned } },
      )
      io.to(authorized.groupId).emit('message:pinned', {
        groupId: authorized.groupId,
        messageId,
        pinned,
      })
    } catch (error) {
      console.error('Chat pin socket error:', error)
      socket.emit('chat:error', { message: 'Unable to update message pin' })
    }
  })

  // 9. Disconnect Cleanup
  socket.on('disconnect', () => {
    groupPresence.forEach((roomUsers, groupId) => {
      if (roomUsers.has(socket.id)) {
        roomUsers.delete(socket.id)
        const activeMembers = getActiveMembers(roomUsers)
        io.to(groupId).emit('presence:update', {
          groupId,
          onlineCount: activeMembers.length,
          members: activeMembers,
        })
      }
    })
  })
}

export default registerChatSocket
