import assert from 'node:assert/strict'
import test from 'node:test'
import {
  startMember2TestServer,
  testFixtureModels,
  waitForSocketEvent,
} from './helpers/member2TestServer.js'

test('Member 2 socket features work with isolated MongoDB fixtures', {
  skip: process.env.TEST_MONGO_URI
    ? false
    : 'Set TEST_MONGO_URI to a local MongoDB URI with the studysphere_test database',
}, async (t) => {
  const fixture = await startMember2TestServer('member2-features')
  const sender = fixture.connectSocket('leader')
  const recipient = fixture.connectSocket('student')
  t.after(async () => {
    sender.disconnect()
    recipient.disconnect()
    await fixture.close()
  })

  await Promise.all([
    new Promise((resolve, reject) => {
      sender.once('connect', resolve)
      sender.once('connect_error', reject)
    }),
    new Promise((resolve, reject) => {
      recipient.once('connect', resolve)
      recipient.once('connect_error', reject)
    }),
  ])

  await t.test('group chat broadcasts and persists messages, replies, and controls', async () => {
    const senderJoined = waitForSocketEvent(sender, 'group:joined')
    const recipientJoined = waitForSocketEvent(recipient, 'group:joined')
    sender.emit('group:join', fixture.groupId)
    recipient.emit('group:join', fixture.groupId)
    await Promise.all([senderJoined, recipientJoined])

    const messagePromise = waitForSocketEvent(
      recipient,
      'message:new',
      (message) => message.content === 'Socket-backed fixture message',
    )
    sender.emit('message:send', {
      groupId: fixture.groupId,
      content: 'Socket-backed fixture message',
    })
    const message = await messagePromise
    assert.equal(String(message.senderId._id), String(fixture.users.leader._id))
    assert.ok(await testFixtureModels.Message.exists({ _id: message._id }))

    const editPromise = waitForSocketEvent(recipient, 'message:edited')
    sender.emit('message:edit', {
      groupId: fixture.groupId,
      messageId: message._id,
      content: 'Updated through socket',
    })
    await editPromise
    let stored = await testFixtureModels.Message.findById(message._id).lean()
    assert.equal(stored.content, 'Updated through socket')
    assert.equal(stored.isEdited, true)

    const reactionPromise = waitForSocketEvent(recipient, 'message:reaction_update')
    sender.emit('message:react', {
      groupId: fixture.groupId,
      messageId: message._id,
      emoji: '🔥',
    })
    await reactionPromise
    stored = await testFixtureModels.Message.findById(message._id).lean()
    assert.equal(stored.reactions.length, 1)
    assert.equal(stored.reactions[0].emoji, '🔥')

    const removeReactionPromise = waitForSocketEvent(recipient, 'message:reaction_update')
    sender.emit('message:react', {
      groupId: fixture.groupId,
      messageId: message._id,
      emoji: '🔥',
    })
    assert.equal((await removeReactionPromise).added, false)
    stored = await testFixtureModels.Message.findById(message._id).lean()
    assert.equal(stored.reactions.length, 0)

    const addAgainPromise = waitForSocketEvent(recipient, 'message:reaction_update', (event) => event.added)
    sender.emit('message:react', {
      groupId: fixture.groupId,
      messageId: message._id,
      emoji: '🔥',
    })
    await addAgainPromise

    const pinPromise = waitForSocketEvent(recipient, 'message:pinned')
    sender.emit('message:pin', {
      groupId: fixture.groupId,
      messageId: message._id,
      pinned: true,
    })
    await pinPromise
    stored = await testFixtureModels.Message.findById(message._id).lean()
    assert.equal(stored.pinned, true)

    const replyPromise = waitForSocketEvent(
      recipient,
      'message:new',
      (reply) => reply.content === 'Reply to persisted message',
    )
    sender.emit('message:send', {
      groupId: fixture.groupId,
      content: 'Reply to persisted message',
      replyTo: { messageId: message._id, senderName: 'jojo', content: 'Updated through socket' },
    })
    const reply = await replyPromise
    assert.equal(String(reply.replyTo.messageId), message._id)

    const deletePromise = waitForSocketEvent(recipient, 'message:deleted')
    sender.emit('message:delete', { groupId: fixture.groupId, messageId: message._id })
    await deletePromise
    assert.equal(await testFixtureModels.Message.exists({ _id: message._id }), null)
  })

  await t.test('typing and presence reach active group members', async () => {
    const typingPromise = waitForSocketEvent(
      recipient,
      'typing:update',
      (event) => event.userId === String(fixture.users.leader._id) && event.isTyping,
    )
    sender.emit('typing:start', { groupId: fixture.groupId })
    assert.equal((await typingPromise).userName, fixture.users.leader.name)

    const presencePromise = waitForSocketEvent(
      recipient,
      'presence:update',
      (event) => event.members?.some((member) => String(member.id || member._id) === String(fixture.users.student._id)),
    )
    recipient.emit('group:join', fixture.groupId)
    assert.ok((await presencePromise).members.length >= 2)
  })
})
