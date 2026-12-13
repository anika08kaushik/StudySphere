import mongoose from 'mongoose'
import Message from '../models/Message.js'
import Membership from '../models/Membership.js'
import StudyGroup from '../models/StudyGroup.js'
import { createNotification } from '../services/notificationService.js'

const ensureDatabase = (response) => {
  if (mongoose.connection.readyState === 1) return true
  response.status(503).json({ success: false, message: 'Chat data is temporarily unavailable' })
  return false
}

const getGroupAccessError = async (groupId, userId) => {
  const group = await StudyGroup.findById(groupId).select('name').lean()
  if (!group) return { status: 404, message: 'Study group not found' }
  if (group.name === 'Student Lounge') return null

  const membership = await Membership.findOne({ userId, groupId, status: 'active' })
  return membership ? null : { status: 403, message: 'You are not an active member of this study group' }
}

const respondGroupAccessError = (response, error) =>
  response.status(error.status).json({ success: false, message: error.message })

export const getMessages = async (request, response) => {
  try {
    const { groupId } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(groupId)) {
      return response.status(400).json({ success: false, message: 'Invalid group ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const accessError = await getGroupAccessError(groupId, userId)
    if (accessError) return respondGroupAccessError(response, accessError)

    const { search } = request.query
    const query = { groupId }
    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i')
      query.$or = [
        { content: regex },
        { 'attachments.name': regex },
      ]
    }

    const messages = await Message.find(query)
      .populate('senderId', 'name profilePhoto messageBubbleColor')
      .populate('replyTo.messageId')
      .sort({ createdAt: 1 })

    response.status(200).json({
      success: true,
      data: messages,
    })
  } catch (error) {
    console.error('Get messages error:', error)
    response.status(500).json({
      success: false,
      message: 'Failed to fetch messages',
    })
  }
}

export const createMessage = async (request, response) => {
  try {
    const { groupId } = request.params
    const { content, replyTo, mentions = [], attachments = [] } = request.body
    const userId = request.user?.userId
    const userName = request.user?.name || 'Student'

    const trimmedContent = (content || '').trim()

    if (!trimmedContent && (!attachments || attachments.length === 0)) {
      return response.status(400).json({
        success: false,
        message: 'Message content or attachment is required',
      })
    }

    if (!mongoose.isValidObjectId(groupId)) {
      return response.status(400).json({ success: false, message: 'Invalid group ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const accessError = await getGroupAccessError(groupId, userId)
    if (accessError) return respondGroupAccessError(response, accessError)

    const message = await Message.create({
      groupId,
      senderId: userId,
      content: trimmedContent,
      replyTo: replyTo || null,
      mentions,
      attachments,
    })

    const populatedMessage = await message.populate('senderId', 'name profilePhoto messageBubbleColor')

    // Trigger mention notifications
    if (Array.isArray(mentions)) {
      for (const mentionId of mentions) {
        createNotification({
          recipient: mentionId,
          sender: userId,
          groupId,
          type: 'mention',
          title: 'New Chat Mention',
          message: `${userName} mentioned you in chat: "${trimmedContent.slice(0, 50)}..."`,
        })
      }
    }

    response.status(201).json({
      success: true,
      data: populatedMessage,
    })
  } catch (error) {
    console.error('Create message error:', error)
    response.status(500).json({
      success: false,
      message: 'Failed to create message',
    })
  }
}

export const editMessage = async (request, response) => {
  try {
    const { messageId } = request.params
    const { content } = request.body
    const userId = request.user?.userId

    if (!content || !content.trim()) {
      return response.status(400).json({ success: false, message: 'Updated content is required' })
    }
    if (!mongoose.isValidObjectId(messageId)) {
      return response.status(400).json({ success: false, message: 'Invalid message ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const message = await Message.findById(messageId)
    if (!message) {
      return response.status(404).json({ success: false, message: 'Message not found' })
    }
    const accessError = await getGroupAccessError(message.groupId, userId)
    if (accessError) return respondGroupAccessError(response, accessError)

    if (String(message.senderId) !== String(userId)) {
      return response.status(403).json({ success: false, message: 'You can only edit your own messages' })
    }

    message.content = content.trim()
    message.isEdited = true
    message.editedAt = new Date()
    await message.save()

    const populated = await message.populate('senderId', 'name profilePhoto messageBubbleColor')
    response.status(200).json({ success: true, data: populated })
  } catch (error) {
    console.error('Edit message error:', error)
    response.status(500).json({ success: false, message: 'Failed to edit message' })
  }
}

export const deleteMessage = async (request, response) => {
  try {
    const { messageId } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(messageId)) {
      return response.status(400).json({ success: false, message: 'Invalid message ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const message = await Message.findById(messageId)
    if (!message) {
      return response.status(404).json({ success: false, message: 'Message not found' })
    }
    const accessError = await getGroupAccessError(message.groupId, userId)
    if (accessError) return respondGroupAccessError(response, accessError)

    // Check if user is the sender or a group leader/admin
    const isSender = String(message.senderId) === String(userId)
    if (!isSender) {
      const membership = await Membership.findOne({
        userId,
        groupId: message.groupId,
        role: { $in: ['leader', 'admin'] },
        status: 'active',
      })
      if (!membership) {
        return response.status(403).json({ success: false, message: 'You do not have permission to delete this message' })
      }
    }

    await Message.findByIdAndDelete(messageId)
    response.status(200).json({ success: true, message: 'Message deleted successfully' })
  } catch (error) {
    console.error('Delete message error:', error)
    response.status(500).json({ success: false, message: 'Failed to delete message' })
  }
}

export const togglePinMessage = async (request, response) => {
  try {
    const { messageId } = request.params
    const userId = request.user?.userId
    if (!mongoose.isValidObjectId(messageId)) {
      return response.status(400).json({ success: false, message: 'Invalid message ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const message = await Message.findById(messageId)
    if (!message) {
      return response.status(404).json({ success: false, message: 'Message not found' })
    }
    const accessError = await getGroupAccessError(message.groupId, userId)
    if (accessError) return respondGroupAccessError(response, accessError)

    message.pinned = !message.pinned
    await message.save()

    response.status(200).json({ success: true, data: message })
  } catch (error) {
    console.error('Toggle pin error:', error)
    response.status(500).json({ success: false, message: 'Failed to pin/unpin message' })
  }
}

export const toggleReaction = async (request, response) => {
  try {
    const { messageId } = request.params
    const { emoji } = request.body
    const userId = request.user?.userId
    const userName = request.user?.name || 'Student'

    if (!emoji) {
      return response.status(400).json({ success: false, message: 'Emoji is required' })
    }

    if (!mongoose.isValidObjectId(messageId)) {
      return response.status(400).json({ success: false, message: 'Invalid message ID' })
    }
    if (!mongoose.isValidObjectId(userId)) {
      return response.status(401).json({ success: false, message: 'Authentication required' })
    }
    if (!ensureDatabase(response)) return

    const message = await Message.findById(messageId)
    if (!message) {
      return response.status(404).json({ success: false, message: 'Message not found' })
    }
    const accessError = await getGroupAccessError(message.groupId, userId)
    if (accessError) return respondGroupAccessError(response, accessError)

    const existingIndex = message.reactions.findIndex(
      (r) => r.emoji === emoji && String(r.userId) === String(userId)
    )

    if (existingIndex > -1) {
      message.reactions.splice(existingIndex, 1)
    } else {
      message.reactions.push({ emoji, userId, userName })
    }

    await message.save()
    response.status(200).json({ success: true, data: message.reactions })
  } catch (error) {
    console.error('Toggle reaction error:', error)
    response.status(500).json({ success: false, message: 'Failed to toggle reaction' })
  }
}