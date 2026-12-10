import assert from 'node:assert/strict'
import test from 'node:test'
import {
  startMember2TestServer,
  testFixtureModels,
  waitForSocketEvent,
} from './helpers/member2TestServer.js'

test('chat mention delivery and recipient notification persistence use isolated fixtures', {
  skip: process.env.TEST_MONGO_URI
    ? false
    : 'Set TEST_MONGO_URI to a local MongoDB URI with the studysphere_test database',
}, async (t) => {
  const fixture = await startMember2TestServer('chat-mentions-pipeline')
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
  const senderJoined = waitForSocketEvent(sender, 'group:joined')
  const recipientJoined = waitForSocketEvent(recipient, 'group:joined')
  sender.emit('group:join', fixture.groupId)
  recipient.emit('group:join', fixture.groupId)
  await Promise.all([senderJoined, recipientJoined])

  await t.test('only the mentioned recipient receives and retains the notification', async () => {
    const notificationPromise = waitForSocketEvent(
      recipient,
      'notification:new',
      (notification) => notification.type === 'mention',
    )
    let senderReceivedRecipientNotification = false
    const senderNotificationListener = (notification) => {
      if (notification.type === 'mention') senderReceivedRecipientNotification = true
    }
    sender.on('notification:new', senderNotificationListener)

    const messagePromise = waitForSocketEvent(sender, 'message:new')
    sender.emit('message:send', {
      groupId: fixture.groupId,
      content: 'Please review this isolated mention',
      mentions: [String(fixture.users.student._id)],
    })
    const [notification, message] = await Promise.all([notificationPromise, messagePromise])
    sender.off('notification:new', senderNotificationListener)

    assert.equal(String(notification.recipient), String(fixture.users.student._id))
    assert.equal(notification.type, 'mention')
    assert.match(notification.message, /Please review this isolated mention/)
    assert.equal(message.content, 'Please review this isolated mention')

    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(senderReceivedRecipientNotification, false)
    assert.ok(await testFixtureModels.Notification.exists({
      _id: notification._id,
      recipient: fixture.users.student._id,
      read: false,
    }))

    const listed = await fixture.api('/notifications', {}, fixture.tokens.student)
    assert.equal(listed.status, 200)
    assert.ok(listed.data.data.some((item) => item._id === notification._id))

    const markedRead = await fixture.api(`/notifications/${notification._id}/read`, {
      method: 'PATCH',
    }, fixture.tokens.student)
    assert.equal(markedRead.status, 200)
    assert.equal(
      await testFixtureModels.Notification.exists({ _id: notification._id, read: false }),
      null,
    )
  })
})
